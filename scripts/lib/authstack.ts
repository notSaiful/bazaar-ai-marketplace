/**
 * A real local Supabase Auth stack with no Docker: embedded PostgreSQL 17 + the official Supabase Auth server (GoTrue, built into
 * .local/bin/gotrue by npm run auth:build) + a local SMTP sink that captures verification and password-reset emails.
 * The hosted Supabase project is never contacted.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { existsSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { applyMigrations, startLocalPostgres, type LocalPg } from "./localpg";
import { startMailSink, type MailSink } from "./mailsink";
import { startGateway } from "./gateway";

const root = new URL("../../", import.meta.url).pathname;
const GOTRUE = join(root, ".local/bin/gotrue");

const b64 = (o: object | Buffer) => Buffer.from(o instanceof Buffer ? o : JSON.stringify(o)).toString("base64url");
export const signJwt = (payload: object, secret: string) => {
  const h = b64({ alg: "HS256", typ: "JWT" }), p = b64(payload);
  return `${h}.${p}.${createHmac("sha256", secret).update(`${h}.${p}`).digest("base64url")}`;
};
const freePort = () => new Promise<number>((res, rej) => { const s = createServer(); s.unref(); s.on("error", rej); s.listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });

export interface AuthStack {
  pg: LocalPg; mail: MailSink; authUrl: string; jwtSecret: string;
  /** What the app uses as NEXT_PUBLIC_SUPABASE_URL: a gateway that serves the auth server under /auth/v1, like a real Supabase project. */
  supabaseUrl: string;
  /** Supabase-style keys. The local server does not validate the anon key; the service token is a real admin JWT. */
  anonKey: string; serviceKey: string;
  admin: (path: string, init?: RequestInit) => Promise<Response>;
  stop(): Promise<void>;
}

export async function startAuthStack(opts: { jwtExpSeconds?: number; siteUrl?: string; dir?: string; persistent?: boolean; pgPort?: number; authPort?: number; mailPort?: number; gatewayPort?: number; jwtSecret?: string; logFile?: string } = {}): Promise<AuthStack> {
  if (!existsSync(GOTRUE)) throw new Error("The auth server binary is missing. Run: npm run auth:build");
  const siteUrl = opts.siteUrl ?? "http://localhost:3000";
  const jwtSecret = opts.jwtSecret ?? randomBytes(32).toString("hex");
  const authPort = opts.authPort ?? (await freePort());
  const mail = await startMailSink(opts.mailPort ?? 0);
  const gateway = await startGateway(authPort, opts.gatewayPort ?? 0);
  const pg = await startLocalPostgres({ dir: opts.dir, port: opts.pgPort, persistent: opts.persistent, maxConnections: 40, skipMigrations: true });
  const fresh = !(await pg.pool.query("select 1 from pg_roles where rolname = 'supabase_auth_admin'")).rowCount;
  const dbUrl = new URL(pg.url);
  const authDbUrl = `postgres://supabase_auth_admin:authpw@${dbUrl.host}${dbUrl.pathname}`;

  const env = {
    ...process.env,
    GOTRUE_DB_DRIVER: "postgres", DATABASE_URL: authDbUrl, DB_NAMESPACE: "auth",
    GOTRUE_JWT_SECRET: jwtSecret, GOTRUE_JWT_EXP: String(opts.jwtExpSeconds ?? 3600), GOTRUE_JWT_AUD: "authenticated",
    GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated", GOTRUE_JWT_ADMIN_ROLES: "service_role",
    API_EXTERNAL_URL: `${gateway.url}/auth/v1`, GOTRUE_MAILER_URLPATHS_INVITE: "/auth/v1/verify", GOTRUE_MAILER_URLPATHS_CONFIRMATION: "/auth/v1/verify", GOTRUE_MAILER_URLPATHS_RECOVERY: "/auth/v1/verify", GOTRUE_MAILER_URLPATHS_EMAIL_CHANGE: "/auth/v1/verify", GOTRUE_SITE_URL: siteUrl, GOTRUE_URI_ALLOW_LIST: "http://localhost:*/**,http://127.0.0.1:*/**",
    GOTRUE_API_HOST: "127.0.0.1", PORT: String(authPort),
    GOTRUE_DISABLE_SIGNUP: "false", GOTRUE_EXTERNAL_EMAIL_ENABLED: "true", GOTRUE_MAILER_AUTOCONFIRM: "false",
    GOTRUE_SMTP_HOST: "127.0.0.1", GOTRUE_SMTP_PORT: String(mail.port), GOTRUE_SMTP_ADMIN_EMAIL: "no-reply@bazaar.local", GOTRUE_SMTP_SENDER_NAME: "Bazaar",
    GOTRUE_SECURITY_REFRESH_TOKEN_ROTATION_ENABLED: "true", GOTRUE_PASSWORD_MIN_LENGTH: "8", GOTRUE_RATE_LIMIT_EMAIL_SENT: "1000", GOTRUE_SMTP_MAX_FREQUENCY: "0s",
    GOTRUE_MAILER_OTP_EXP: "3600", GOTRUE_LOG_LEVEL: "warn",
  };

  if (fresh) {
    await pg.pool.query(`
      create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
      create role supabase_auth_admin noinherit createrole login password 'authpw';
      create schema auth authorization supabase_auth_admin;
      grant usage on schema public to anon, authenticated, service_role;
      grant create on database bazaar to supabase_auth_admin;
      alter role supabase_auth_admin set search_path = auth;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
      alter default privileges in schema public grant all on functions to anon, authenticated, service_role;`);
    const m = spawnSync(GOTRUE, ["migrate"], { env, encoding: "utf8" });
    if (m.status !== 0) { await pg.stop(); await mail.stop(); throw new Error(`auth migrate failed: ${(m.stderr || m.stdout).slice(-600)}`); }
    // The helper functions every Supabase project has (definitions as in Supabase's own init scripts).
    await pg.pool.query(`
      create or replace function auth.jwt() returns jsonb language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claim', true), ''), nullif(current_setting('request.jwt.claims', true), ''))::jsonb $$;
      create or replace function auth.uid() returns uuid language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
      create or replace function auth.role() returns text language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'))::text $$;
      grant usage on schema auth to anon, authenticated, service_role;
      grant execute on all functions in schema auth to anon, authenticated, service_role;
      grant select on auth.users to service_role;`);
    await applyMigrations(pg.pool);
  }

  mkdirSync(join(root, ".local/logs"), { recursive: true });
  const logFd = openSync(opts.logFile ?? join(root, ".local/logs/gotrue.log"), "a");
  const server: ChildProcess = spawn(GOTRUE, ["serve"], { env, stdio: ["ignore", logFd, logFd] });
  const authUrl = `http://127.0.0.1:${authPort}`;
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${authUrl}/health`)).ok) break; } catch { /* not up yet */ }
    if (server.exitCode !== null) throw new Error(`auth server exited (${server.exitCode}); see .local/logs/gotrue.log`);
    await new Promise((r) => setTimeout(r, 500));
    if (i === 59) throw new Error("auth server did not become healthy");
  }
  const now = Math.floor(Date.now() / 1000), far = now + 10 * 365 * 86400;
  const anonKey = signJwt({ role: "anon", iss: "bazaar-local", iat: now, exp: far }, jwtSecret);
  const serviceKey = signJwt({ role: "service_role", iss: "bazaar-local", iat: now, exp: far }, jwtSecret);
  return {
    pg, mail, authUrl, supabaseUrl: gateway.url, jwtSecret, anonKey, serviceKey,
    admin: (path, init = {}) => fetch(`${authUrl}${path}`, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${serviceKey}`, apikey: serviceKey, ...(init.headers ?? {}) } }),
    async stop() { server.kill("SIGTERM"); await new Promise((r) => setTimeout(r, 300)); await gateway.stop(); await mail.stop(); await pg.stop(); },
  };
}
