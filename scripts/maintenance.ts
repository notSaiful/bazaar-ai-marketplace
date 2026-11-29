/**
 * Runs the scheduled maintenance (expire unpaid checkouts, cancel orders no seller accepted) against DATABASE_URL.
 * One pass:           npm run maintenance
 * Every N seconds:    npm run maintenance -- --every 60      (for a server, launchd or a container that is not on Vercel Cron)
 */
import { getPool } from "../src/lib/pg";
import { runMaintenance } from "../src/modules/jobs/pg";

const every = (() => { const i = process.argv.indexOf("--every"); return i > 0 ? Math.max(10, Number(process.argv[i + 1]) || 60) : 0; })();
async function main() {
  const pool = getPool(); if (!pool) { console.error("DATABASE_URL is not set."); process.exit(1); }
  do {
    const ran = await runMaintenance(pool);
    console.log(new Date().toISOString(), ran.map((r) => `${r.job}:${r.status}${r.result ? " " + JSON.stringify(r.result) : ""}`).join(" | "));
    if (ran.some((r) => r.status === "error")) process.exitCode = 1;
    if (every) await new Promise((r) => setTimeout(r, every * 1000));
  } while (every);
  await pool.end();
}
void main().catch((e) => { console.error(e); process.exit(1); });
