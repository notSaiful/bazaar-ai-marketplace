/**
 * Live check of AI campaign generation against the configured provider and the dev database (default: the free local Ollama model).
 *   DATABASE_URL=... npm run growth:live      (never uses a paid provider unless explicitly enabled; see src/lib/ai/budget.ts)
 */
import { getSql } from "../src/lib/pg";
import { envFromProcess } from "../src/lib/ai/structured";
import { createCampaign } from "../src/modules/growth/repo";
import { generateCampaign } from "../src/modules/growth/generate";

async function main() {
  const sql = getSql();
  if (!sql) { console.error("DATABASE_URL is not set (run npm run dev:db first)"); process.exit(2); }
  const v = (await sql.query<{ id: string }>("select id from vendors where slug like 'rangrez%' limit 1"))[0];
  const ps = await sql.query<{ id: string }>("select id from products where vendor_id = $1::uuid and status = 'live' order by title limit 2", [v.id]);
  const id = await createCampaign(sql, v.id, { name: "Live model check", objective: "launch", channel: "instagram", budgetPaise: 300000, productIds: ps.map((p) => p.id) });
  const base = envFromProcess();
  const t0 = Date.now();
  const r = await generateCampaign(sql, v.id, id, { env: { ...base, limits: { ...base.limits, timeoutMs: 240_000, maxOutputTokens: 3500 } } });
  console.log(JSON.stringify({ seconds: Math.round((Date.now() - t0) / 1000), ok: r.ok, ...(r.ok ? { provider: r.meta.provider, model: r.meta.model, mocked: r.meta.mocked, attempts: r.meta.attempts, outputTokens: r.meta.outputTokens, costUsd: r.meta.costUsd, warnings: r.warnings, positioning: r.data.positioning, captions: r.data.captions, angles: r.data.angles.map((a) => a.name) } : { code: r.code, error: r.error }) }, null, 2));
  process.exit(r.ok ? 0 : 1);
}
void main();
