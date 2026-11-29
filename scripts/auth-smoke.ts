/** Smoke test of the local Supabase Auth stack: signup -> verification email -> verify -> login -> claims. npm run auth:smoke */
import { startAuthStack } from "./lib/authstack";

async function main() {
  const t0 = Date.now();
  const s = await startAuthStack();
  console.log(`auth stack up in ${Date.now() - t0} ms: ${s.authUrl}`);
  const h = (await (await fetch(`${s.authUrl}/health`)).json()) as { name?: string; version?: string };
  console.log("health:", JSON.stringify(h));
  const signup = await fetch(`${s.authUrl}/signup`, { method: "POST", headers: { "content-type": "application/json", apikey: s.anonKey }, body: JSON.stringify({ email: "asha@example.com", password: "correct-horse-1" }) });
  console.log("signup status:", signup.status);
  const mail = await s.mail.waitFor((m) => m.to.includes("asha@example.com"));
  console.log("email subject:", mail.subject);
  const link = /https?:\/\/[^\s"'<>]+verify[^\s"'<>]+/.exec(mail.body)?.[0]?.replace(/&amp;/g, "&");
  console.log("verification link:", link?.replace(/token=[^&]+/, "token=…"));
  const early = await fetch(`${s.authUrl}/token?grant_type=password`, { method: "POST", headers: { "content-type": "application/json", apikey: s.anonKey }, body: JSON.stringify({ email: "asha@example.com", password: "correct-horse-1" }) });
  console.log("login before verifying:", early.status, "(expected 400)");
  const v = await fetch(link!, { redirect: "manual" });
  console.log("verify status:", v.status, "->", (v.headers.get("location") ?? "").slice(0, 70));
  const login = await fetch(`${s.authUrl}/token?grant_type=password`, { method: "POST", headers: { "content-type": "application/json", apikey: s.anonKey }, body: JSON.stringify({ email: "asha@example.com", password: "correct-horse-1" }) });
  const j = (await login.json()) as { access_token?: string; user?: { id: string } };
  const claims = j.access_token ? JSON.parse(Buffer.from(j.access_token.split(".")[1], "base64url").toString()) : null;
  console.log("login after verifying:", login.status, "| role:", claims?.role, "| sub is uuid:", /^[0-9a-f-]{36}$/.test(claims?.sub ?? ""), "| app_metadata:", JSON.stringify(claims?.app_metadata));
  const row = (await s.pg.sql.query<{ n: number }>("select count(*)::int as n from auth.users where email = 'asha@example.com'"))[0];
  console.log("user row in auth.users:", row.n);
  await s.stop();
}
void main().catch((e) => { console.error("FAILED:", e.message); process.exitCode = 1; });
