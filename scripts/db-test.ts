/**
 * Runs the Supabase migrations and the SQL regression tests on an in-process Postgres (PGlite), with no external service:
 *   npm run db:test
 * A small Supabase compatibility layer (roles, auth schema, default grants) is created first. This PGlite build has no
 * pgvector, so the vector column, its HNSW index and the semantic search function are stripped locally; they are verified
 * on the hosted project instead. Every other statement in supabase/migrations runs unchanged.
 */
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../supabase/", import.meta.url).pathname;

export const SUPABASE_SHIM = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), aud text, role text, email text, email_confirmed_at timestamptz, raw_app_meta_data jsonb not null default '{}'::jsonb, raw_user_meta_data jsonb not null default '{}'::jsonb);
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim', true), ''), nullif(current_setting('request.jwt.claims', true), ''))::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
grant usage on schema public, auth to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

/** Removes the pgvector-only statements (see header). Throws if an expected pattern is missing, so drift is noticed. */
export function stripVector(file: string, sql: string): string {
  let out = sql;
  const drop = (re: RegExp, expectIn: string) => {
    if (file.startsWith(expectIn) && !re.test(out)) throw new Error(`stripVector: pattern ${re} not found in ${file}`);
    out = out.replace(re, "");
  };
  drop(/create extension if not exists vector;\n/, "0001");
  out = out.replace(/embedding vector\(1536\),/, "embedding real[],");
  drop(/create index products_embedding_idx[^;]*;\n/, "0001");
  drop(/-- Hybrid search:[\s\S]*?\$\$;\n/, "0003");
  drop(/alter function search_products\(text, vector, int\) set search_path = public;\n/, "0005");
  return out;
}

export async function bootDatabase(): Promise<PGlite> {
  const db = new PGlite({ extensions: { pg_trgm } });
  await db.exec(SUPABASE_SHIM);
  await db.exec("create extension if not exists pg_trgm;");
  const files = readdirSync(join(root, "migrations")).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    try { await db.exec(stripVector(f, readFileSync(join(root, "migrations", f), "utf8"))); }
    catch (e) { throw new Error(`migration ${f} failed: ${(e as Error).message}`); }
  }
  return db;
}

async function main() {
  const t0 = Date.now();
  const db = await bootDatabase();
  console.log(`migrations applied on PGlite in ${Date.now() - t0} ms`);
  const tests = readdirSync(join(root, "tests")).filter((f) => f.endsWith(".test.sql")).sort();
  let failed = 0;
  for (const f of tests) {
    let verdict = "no verdict (the test did not raise its RESULT line)";
    try { await db.exec(readFileSync(join(root, "tests", f), "utf8")); }
    catch (e) { verdict = (e as Error).message.split("\n").filter(Boolean).slice(0, 12).join("\n"); }
    const pass = /^RESULT: PASS/m.test(verdict);
    if (!pass) failed++;
    console.log(`${pass ? "PASS" : "FAIL"}  ${f}  ${pass ? verdict.split("\n")[0] : "\n" + verdict}`);
  }
  await db.close();
  process.exit(failed ? 1 : 0);
}
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) void main();
