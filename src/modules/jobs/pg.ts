/**
 * Scheduled maintenance for the marketplace: release stock held by checkouts that were never paid, and cancel + refund paid orders no
 * seller accepted in time. The work lives in database functions (idempotent: running them twice changes nothing the second time);
 * this module makes sure something reliably CALLS them, records every run, never lets two workers run the same job at once, retries
 * transient failures, and recovers from a worker that died mid-run.
 */
import type pg from "pg";

export interface JobDef { name: string; sql: string; args?: () => unknown[] }
export interface JobResult { job: string; status: "ok" | "error" | "skipped"; attempts: number; ms: number; result?: Record<string, unknown>; error?: string }

/** Hours a paid order may wait for the seller to accept it. Configurable, bounded, never below 1. */
export const unacceptedHours = () => { const n = Number(process.env.UNACCEPTED_ORDER_HOURS); return Number.isFinite(n) && n >= 1 && n <= 720 ? Math.floor(n) : 48; };

export const JOBS: JobDef[] = [
  { name: "expire_checkouts", sql: "select expire_stale_groups() as released" },
  { name: "expire_unaccepted_orders", sql: "select expire_unaccepted_orders($1::int) as cancelled", args: () => [unacceptedHours()] },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runMaintenance(pool: pg.Pool, o: { jobs?: JobDef[]; retries?: number; backoffMs?: number; staleMinutes?: number } = {}): Promise<JobResult[]> {
  const jobs = o.jobs ?? JOBS, retries = o.retries ?? 2, backoff = o.backoffMs ?? 250;
  await pool.query("select abandon_stale_job_runs($1::int)", [o.staleMinutes ?? 15]).catch(() => undefined);   // a worker that died leaves 'running' rows behind
  const out: JobResult[] = [];
  for (const j of jobs) {
    const t0 = Date.now(); const c = await pool.connect();
    try {
      // One worker per job across all servers: the advisory lock belongs to this connection and vanishes if it dies.
      const got = (await c.query("select pg_try_advisory_lock(hashtext($1)) as ok", ["maintenance:" + j.name])).rows[0].ok as boolean;
      if (!got) { out.push({ job: j.name, status: "skipped", attempts: 0, ms: Date.now() - t0 }); continue; }
      try {
        const run = (await c.query("insert into job_runs (job, status) values ($1, 'running') returning id", [j.name])).rows[0].id as number;
        let last = "";
        for (let attempt = 1; attempt <= retries + 1; attempt++) {
          try {
            const r = (await c.query(j.sql, j.args?.() ?? [])).rows[0] as Record<string, unknown>;
            await c.query("update job_runs set status = 'ok', attempt = $2, finished_at = now(), result = $3::jsonb where id = $1", [run, attempt, JSON.stringify(r)]);
            out.push({ job: j.name, status: "ok", attempts: attempt, ms: Date.now() - t0, result: r }); last = "";
            break;
          } catch (e) {
            last = (e as Error).message;
            if (attempt > retries) {
              await c.query("update job_runs set status = 'error', attempt = $2, finished_at = now(), error = $3 where id = $1", [run, attempt, last.slice(0, 500)]);
              out.push({ job: j.name, status: "error", attempts: attempt, ms: Date.now() - t0, error: "failed" });   // details are in job_runs, not in a response
            } else await sleep(backoff * attempt);
          }
        }
      } finally { await c.query("select pg_advisory_unlock(hashtext($1))", ["maintenance:" + j.name]).catch(() => undefined); }
    } finally { c.release(); }
  }
  return out;
}
