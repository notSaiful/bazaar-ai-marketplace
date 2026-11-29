/**
 * Scheduled maintenance on real PostgreSQL: unpaid checkouts are released, orders no seller accepts are cancelled and refunded, runs are
 * idempotent and never overlap, transient failures retry, permanent ones are recorded without leaking, crashed runs are recovered, and the
 * HTTP trigger refuses everyone without the secret.   npm run jobs:test
 */
import { randomUUID } from "node:crypto";
import { startLocalPostgres } from "./lib/localpg";
import { withUser } from "../src/lib/db-user";
import { runMaintenance, unacceptedHours, type JobDef } from "../src/modules/jobs/pg";

const results: { name: string; pass: boolean }[] = [];
const check = (name: string, pass: boolean, detail?: string) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
const fails = async (p: Promise<unknown>, re?: RegExp) => { try { await p; return false; } catch (e) { return re ? re.test((e as Error).message) : true; } };

async function main() {
  const db = await startLocalPostgres({ maxConnections: 30 });
  const pool = db.pool, q = db.sql.query;
  process.env.DATABASE_URL = db.url; process.env.AUTH_MODE = "supabase"; process.env.SUPABASE_URL = "http://localhost:1"; process.env.SUPABASE_PUBLISHABLE_KEY = "x";
  const mkUser = async (email: string) => { const id = randomUUID(); await q("insert into auth.users (id, aud, role, email) values ($1,'authenticated','authenticated',$2)", [id, email]); return id; };
  const [owner, buyer, other] = [await mkUser("o@t.test"), await mkUser("b@t.test"), await mkUser("x@t.test")];
  const vendor = randomUUID(); await q("insert into vendors (id, owner_id, name, slug, status, commission_bps) values ($1,$2,'Shop','shop','active',1000)", [vendor, owner]);
  const prod = randomUUID(); await q("insert into products (id, vendor_id, title, category, price_paise, mrp_paise, stock, status) values ($1,$2,'Thing','home',50000,50000,100,'live')", [prod, vendor]);
  const stock = async () => Number((await q<{ s: number }>("select stock as s from products where id=$1", [prod]))[0].s);
  const checkout = async (qty: number, key?: string) => (await q<{ r: { group_id: string; orders: { id: string }[] } }>("select create_checkout($1::jsonb, $2::jsonb, $3) as r", [JSON.stringify({ buyer_id: buyer, name: "Asha", phone: "9", address: "1 Road", city: "Pune", pincode: "411045" }), JSON.stringify([{ product_id: prod, qty }]), key ?? null]))[0].r;
  const pay = async (qty: number) => { const c = await checkout(qty, randomUUID()); await q("select capture_payment($1::uuid, $2, '{}'::jsonb)", [c.group_id, "pay_" + randomUUID()]); return c.orders[0].id; };
  const age = (order: string, hours: number) => q("update order_events set at = now() - make_interval(hours => $2) where order_id = $1 and status = 'placed'", [order, hours]);
  const status = async (order: string) => (await q<{ s: string }>("select status as s from orders where id=$1", [order]))[0].s;
  const quick = { backoffMs: 5 };
  const runs = async (job: string) => await q<{ status: string; attempt: number; result: Record<string, unknown> | null; error: string | null }>("select status, attempt, result, error from job_runs where job=$1 order by id", [job]);

  /* ---------- unpaid checkouts ---------- */
  const start = await stock();
  const c1 = await checkout(3); const c2 = await checkout(2);
  check("an unpaid checkout holds stock", (await stock()) === start - 5);
  await q("update order_groups set expires_at = now() - interval '1 minute' where id = $1", [c1.group_id]);
  const r1 = await runMaintenance(pool, quick);
  check("the worker releases a checkout whose 10 minutes ran out, and leaves the one still inside its window", (await stock()) === start - 2 && (await q<{ s: string }>("select status as s from order_groups where id=$1", [c1.group_id]))[0].s === "expired" && (await q<{ s: string }>("select status as s from order_groups where id=$1", [c2.group_id]))[0].s === "pending_payment" && r1.find((r) => r.job === "expire_checkouts")?.result?.released === 1);
  check("the run is recorded with its result", (await runs("expire_checkouts"))[0]?.status === "ok" && (await runs("expire_checkouts"))[0]?.result?.released === 1);
  await q("select release_group($1::uuid, 'failed')", [c2.group_id]);

  /* ---------- orders no seller accepted ---------- */
  const [oOld, oFresh, oAccepted] = [await pay(2), await pay(1), await pay(1)];
  await q("update orders set status = 'accepted' where id = $1", [oAccepted]); await q("insert into order_events (order_id, status, note) values ($1, 'accepted', 'Accepted by the seller')", [oAccepted]);
  await age(oOld, 49); await age(oAccepted, 72);
  const before = await stock();
  const r2 = await runMaintenance(pool, quick);
  check("an order nobody accepted for 48 hours is cancelled and refunded, restocked, and the buyer and the seller are told", (await status(oOld)) === "cancelled" && (await stock()) === before + 2 && r2.find((r) => r.job === "expire_unaccepted_orders")?.result?.cancelled === 1
    && Number((await q<{ n: number }>("select count(*)::int as n from notifications where user_id=$1 and kind='order_cancelled' and order_id=$2", [buyer, oOld]))[0].n) === 1
    && Number((await q<{ n: number }>("select count(*)::int as n from notifications where user_id=$1 and kind='seller_order_expired' and order_id=$2", [owner, oOld]))[0].n) === 1);
  check("a recent order and one the seller already accepted are left alone", (await status(oFresh)) === "placed" && (await status(oAccepted)) === "accepted");
  const r3 = await runMaintenance(pool, quick);
  check("running again changes nothing (idempotent): no second refund, no second restock", r3.every((r) => r.status === "ok") && r3.find((r) => r.job === "expire_unaccepted_orders")?.result?.cancelled === 0 && (await stock()) === before + 2 && Number((await q<{ n: number }>("select count(*)::int as n from ledger_entries where order_id=$1 and event_type='refund'", [oOld]))[0].n) === 3);
  process.env.UNACCEPTED_ORDER_HOURS = "1"; await age(oFresh, 2);
  check("the deadline is configurable and bounded: 1 hour cancels a 2-hour-old order; nonsense falls back to 48", unacceptedHours() === 1 && (await runMaintenance(pool, quick)).find((r) => r.job === "expire_unaccepted_orders")?.result?.cancelled === 1 && (await status(oFresh)) === "cancelled" && (() => { process.env.UNACCEPTED_ORDER_HOURS = "0"; const a = unacceptedHours(); process.env.UNACCEPTED_ORDER_HOURS = "abc"; const b = unacceptedHours(); process.env.UNACCEPTED_ORDER_HOURS = "99999"; const c = unacceptedHours(); delete process.env.UNACCEPTED_ORDER_HOURS; return a === 48 && b === 48 && c === 48; })());

  /* ---------- overlap, concurrency ---------- */
  const oA = await pay(1), oB = await pay(1), oC = await pay(1); await age(oA, 60); await age(oB, 60); await age(oC, 60);
  const racers = await Promise.all([runMaintenance(pool, quick), runMaintenance(pool, quick), runMaintenance(pool, quick), runMaintenance(pool, quick)]);
  const cancelled = racers.flat().filter((r) => r.job === "expire_unaccepted_orders" && r.status === "ok").reduce((n, r) => n + Number(r.result?.cancelled ?? 0), 0);
  check("four workers started at once: the three overdue orders are cancelled exactly once in total, with exactly one refund each", cancelled === 3 && Number((await q<{ n: number }>("select count(*)::int as n from ledger_entries where order_id = any($1::uuid[]) and event_type='refund'", [[oA, oB, oC]]))[0].n) === 9);
  const hold = await pool.connect(); await hold.query("select pg_advisory_lock(hashtext('maintenance:expire_checkouts'))");
  const rs = await runMaintenance(pool, quick);
  check("while another worker holds a job's lock it is skipped (not run twice), and the other job still runs", rs.find((r) => r.job === "expire_checkouts")?.status === "skipped" && rs.find((r) => r.job === "expire_unaccepted_orders")?.status === "ok");
  await hold.query("select pg_advisory_unlock(hashtext('maintenance:expire_checkouts'))"); hold.release();
  check("once the lock is released the job runs again", (await runMaintenance(pool, quick)).find((r) => r.job === "expire_checkouts")?.status === "ok");
  const dead = await pool.connect(); await dead.query("select pg_advisory_lock(hashtext('maintenance:expire_checkouts'))"); dead.release(true);
  check("a worker that dies while holding a lock cannot block the job for ever (the lock belongs to its connection)", (await new Promise((r) => setTimeout(r, 300)), (await runMaintenance(pool, quick)).find((r) => r.job === "expire_checkouts")?.status === "ok"));

  /* ---------- failure handling ---------- */
  // A sequence is not rolled back when a statement fails, so it counts attempts across failures (a table counter would be undone with the error).
  await q("create sequence flaky_seq");
  await q("create function flaky() returns int language plpgsql as $$ declare v int := nextval('flaky_seq'); begin if v < 3 then raise exception 'transient failure number %', v; end if; return v; end $$");
  const flaky: JobDef = { name: "flaky_job", sql: "select flaky() as calls" }, broken: JobDef = { name: "broken_job", sql: "select 1/0 as x" }, fine: JobDef = { name: "fine_job", sql: "select 7 as seven" };
  const rf = await runMaintenance(pool, { ...quick, jobs: [flaky, broken, fine], retries: 2 });
  check("a transient failure is retried and succeeds on the third attempt", rf[0].status === "ok" && rf[0].attempts === 3 && (await runs("flaky_job"))[0].attempt === 3);
  check("a permanent failure is recorded with its message and attempt count, and does not stop the next job", rf[1].status === "error" && rf[1].attempts === 3 && /division by zero/.test((await runs("broken_job"))[0].error ?? "") && rf[2].status === "ok" && rf[2].result?.seven === 7);
  check("the result handed to a caller never carries the database's error text", !JSON.stringify(rf).includes("division") && rf[1].error === "failed");
  await q("insert into job_runs (job, status, started_at) values ('expire_checkouts', 'running', now() - interval '2 hours'), ('expire_checkouts', 'running', now() - interval '1 minute')");
  await runMaintenance(pool, { ...quick, jobs: [fine] });
  const st = await q<{ status: string; age: number }>("select status, extract(epoch from now() - started_at)::int as age from job_runs where job='expire_checkouts' and status in ('running','abandoned') order by id desc limit 4");
  check("a run left 'running' by a crashed worker is marked abandoned; a recent one is left alone", st.some((x) => x.status === "abandoned" && x.age > 3600) && st.some((x) => x.status === "running" && x.age < 600));

  /* ---------- the HTTP trigger ---------- */
  const { GET, POST } = await import("../src/app/api/cron/maintenance/route");
  const call = (h: (r: Request) => Promise<Response>, auth?: string) => h(new Request("http://x/api/cron/maintenance", { headers: auth ? { authorization: auth } : {} }));
  delete process.env.CRON_SECRET;
  check("without CRON_SECRET the endpoint refuses everyone (503), never open", (await call(GET)).status === 503 && (await call(GET, "Bearer anything")).status === 503);
  process.env.CRON_SECRET = "short";
  check("a short CRON_SECRET is treated as not configured", (await call(GET, "Bearer short")).status === 503);
  process.env.CRON_SECRET = "a-long-random-cron-secret-123456";
  check("no header, a wrong secret, a prefix of the secret, and a different scheme are all refused (401)", (await call(GET)).status === 401 && (await call(GET, "Bearer wrong")).status === 401 && (await call(GET, "Bearer a-long-random-cron-secret")).status === 401 && (await call(GET, "Basic a-long-random-cron-secret-123456")).status === 401);
  const ok1 = await call(GET, "Bearer a-long-random-cron-secret-123456"); const body = await ok1.json() as { ran: { job: string; status: string }[] };
  check("the correct secret runs the jobs (GET, as Vercel Cron calls it) and reports each", ok1.status === 200 && body.ran.map((r) => r.job).join() === "expire_checkouts,expire_unaccepted_orders" && body.ran.every((r) => r.status === "ok"));
  check("POST works too, for other schedulers", (await call(POST, "Bearer a-long-random-cron-secret-123456")).status === 200);
  process.env.AUTH_MODE = "demo";
  check("in demo mode there is nothing to schedule: 404 even with the right secret", (await call(GET, "Bearer a-long-random-cron-secret-123456")).status === 404);
  process.env.AUTH_MODE = "supabase";

  /* ---------- who can see the log ---------- */
  const as = <T>(u: string, fn: (c: import("pg").PoolClient) => Promise<T>, admin = false) => withUser(pool, { sub: u, role: "authenticated", ...(admin ? { app_metadata: { role: "admin" } } : {}) }, fn);
  check("only an administrator can read the job log; sellers and customers see nothing and cannot write it", (await as(owner, (c) => c.query("select 1 from job_runs"))).rowCount === 0 && (await as(other, (c) => c.query("select 1 from job_runs"))).rowCount === 0 && (await as(randomUUID(), (c) => c.query("select 1 from job_runs"), true)).rowCount! > 0
    && await fails(as(owner, (c) => c.query("insert into job_runs (job, status) values ('x','ok')")), /permission denied/) && await fails(as(owner, (c) => c.query("select abandon_stale_job_runs(1)")), /permission denied/));

  check("the books balance after every cancellation: ledger reconciles to zero and no stock is negative", Number((await q<{ d: number }>("select difference as d from ledger_reconciliation"))[0].d) === 0 && Number((await q<{ n: number }>("select count(*)::int as n from products where stock < 0"))[0].n) === 0);
  check("no paid order older than the deadline is left waiting to be accepted", Number((await q<{ n: number }>("select count(*)::int as n from orders o where o.status='placed' and (select max(at) from order_events e where e.order_id=o.id and e.status='placed') < now() - interval '48 hours'"))[0].n) === 0);

  await pool.end().catch(() => undefined); await db.stop().catch(() => undefined);
  const bad = results.filter((r) => !r.pass);
  console.log(`\n${results.length - bad.length}/${results.length} maintenance checks passed`);
  process.exit(bad.length ? 1 : 0);
}
void main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
