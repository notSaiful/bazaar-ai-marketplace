/**
 * Genuine concurrency tests on a real multi-connection PostgreSQL 17 (not PGlite): many separate sessions race for the same
 * rows. Verifies the guarantees the money path relies on: no overselling, no duplicate payment capture, no duplicate refund,
 * idempotent checkout, consistent final state when a payment races a cancellation, ledger always balanced.
 *   npm run concurrency
 */
import { randomUUID } from "node:crypto";
import { startLocalPostgres } from "./lib/localpg";

const results: { name: string; pass: boolean; detail?: string }[] = [];
const check = (name: string, pass: boolean, detail?: string) => { results.push({ name, pass, detail }); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
const buyer = JSON.stringify({ name: "Racer", address: "1 Road", city: "Pune", pincode: "411001", phone: "1" });

async function main() {
  const t0 = Date.now();
  const db = await startLocalPostgres({ maxConnections: 40 });
  console.log(`real PostgreSQL ready in ${Date.now() - t0} ms\n`);
  const q = db.sql.query;
  const owner = randomUUID(), vendor = randomUUID();
  await q("insert into auth.users (id, aud, role, email) values ($1,'authenticated','authenticated','race@t.test')", [owner]);
  await q("insert into vendors (id, owner_id, name, slug, status, commission_bps) values ($1,$2,'Race Shop','race','active',1000)", [vendor, owner]);
  const product = async (stock: number, price = 10000) => {
    const id = randomUUID();
    await q("insert into products (id, vendor_id, title, category, price_paise, mrp_paise, stock, status) values ($1,$2,'Race item','x',$3,$3,$4,'live')", [id, vendor, price, stock]);
    return id;
  };
  const stockOf = async (id: string) => Number((await q<{ stock: number }>("select stock from products where id=$1", [id]))[0].stock);
  const checkout = (pid: string, qty = 1, key: string | null = null) =>
    db.pool.query("select create_checkout($1::jsonb, $2::jsonb, $3::text) as r", [buyer, JSON.stringify([{ product_id: pid, qty }]), key]);
  const recon = async () => Number((await q<{ difference: number }>("select difference from ledger_reconciliation"))[0].difference);
  const ok = (rs: PromiseSettledResult<unknown>[]) => rs.filter((r) => r.status === "fulfilled").length;

  /* 1. last unit, 25 sessions */
  const p1 = await product(1);
  const r1 = await Promise.allSettled(Array.from({ length: 25 }, () => checkout(p1)));
  check("25 sessions race for the last unit: exactly one wins", ok(r1) === 1, `winners=${ok(r1)}`);
  check("the last unit leaves stock at exactly 0 (never negative)", (await stockOf(p1)) === 0);
  check("every loser is told the cart is empty, not a database error", r1.filter((r) => r.status === "rejected").every((r) => /cart_empty/.test(String((r as PromiseRejectedResult).reason))));

  /* 2. stock 10, 40 sessions each asking for 1 */
  const p2 = await product(10);
  const r2 = await Promise.allSettled(Array.from({ length: 40 }, () => checkout(p2)));
  const sold = Number((await q<{ s: number }>("select coalesce(sum(qty),0)::int as s from order_items where product_id=$1", [p2]))[0].s);
  check("40 sessions, stock 10: exactly 10 orders succeed", ok(r2) === 10, `winners=${ok(r2)}`);
  check("units sold equals stock available and stock is 0", sold === 10 && (await stockOf(p2)) === 0, `sold=${sold}`);

  /* 3. quantity clamp under contention: stock 7, 5 sessions want 3 each */
  const p3 = await product(7);
  const r3 = await Promise.allSettled(Array.from({ length: 5 }, () => checkout(p3, 3)));
  const sold3 = Number((await q<{ s: number }>("select coalesce(sum(qty),0)::int as s from order_items where product_id=$1", [p3]))[0].s);
  check("contended quantities never oversell (stock 7, 5 sessions want 3: units sold = 7)", sold3 === 7 && (await stockOf(p3)) === 0 && ok(r3) === 3, `sold=${sold3}, orders=${ok(r3)}`);

  /* 4. idempotency key, 15 sessions */
  const p4 = await product(50);
  const key = "race-key-" + randomUUID();
  const r4 = await Promise.allSettled(Array.from({ length: 15 }, () => checkout(p4, 1, key)));
  const groups4 = new Set(r4.flatMap((r) => (r.status === "fulfilled" ? [(r.value.rows[0].r as { group_id: string }).group_id] : [])));
  check("15 retries with one idempotency key create exactly one order group", ok(r4) === 15 && groups4.size === 1 && (await stockOf(p4)) === 49, `groups=${groups4.size}, stock=${await stockOf(p4)}`);

  /* 5. duplicate payment webhook, 12 sessions, same payment id */
  const p5 = await product(5);
  const c5 = (await checkout(p5, 2)).rows[0].r as { group_id: string; orders: { id: string }[] };
  const cap = (pay: string) => db.pool.query("select capture_payment($1::uuid, $2::text, '{}'::jsonb) as ok", [c5.group_id, pay]);
  const r5 = await Promise.allSettled(Array.from({ length: 12 }, () => cap("pay_dup_1")));
  const trues = r5.filter((r) => r.status === "fulfilled" && r.value.rows[0].ok === true).length;
  const ledger5 = Number((await q<{ n: number }>("select count(*)::int as n from ledger_entries where order_id = $1", [c5.orders[0].id]))[0].n);
  check("12 duplicate webhooks with the same payment id capture exactly once", trues === 1 && ledger5 === 3, `captures=${trues}, ledger rows=${ledger5}`);
  check("ledger balances after the duplicate storm", (await recon()) === 0);

  /* 6. different payment ids for the same group */
  const p6 = await product(5);
  const c6 = (await checkout(p6, 1)).rows[0].r as { group_id: string; orders: { id: string }[] };
  const r6 = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => db.pool.query("select capture_payment($1::uuid, $2::text, '{}'::jsonb) as ok", [c6.group_id, `pay_diff_${i}`])));
  const pays6 = Number((await q<{ n: number }>("select count(*)::int as n from payments where group_id=$1", [c6.group_id]))[0].n);
  check("10 different payment ids for one group: exactly one payment is recorded, the rest are refused", ok(r6) === 1 && pays6 === 1, `accepted=${ok(r6)}, payments=${pays6}`);

  /* 7. duplicate refund */
  const refundOrder = c5.orders[0].id;
  const r7 = await Promise.allSettled(Array.from({ length: 8 }, () => db.pool.query("select refund_order($1::uuid)", [refundOrder])));
  const refundRows = Number((await q<{ n: number }>("select count(*)::int as n from ledger_entries where event_id = $1", ["evt_refund_" + refundOrder]))[0].n);
  const audits = Number((await q<{ n: number }>("select count(*)::int as n from audit_log where action='order_refunded' and target=$1", [refundOrder]))[0].n);
  check("8 simultaneous refunds of one order: exactly one succeeds, 3 ledger rows, 1 audit row", ok(r7) === 1 && refundRows === 3 && audits === 1, `succeeded=${ok(r7)}, rows=${refundRows}, audits=${audits}`);
  check("refund restocked exactly once (stock 5 - 2 + 2 = 5)", (await stockOf(p5)) === 5);

  /* 8. duplicate fulfilment step */
  const r8 = await Promise.allSettled(Array.from({ length: 8 }, () => db.pool.query("select advance_order_server($1::uuid, 'accepted', $2::uuid)", [c6.orders[0].id, vendor])));
  const events8 = Number((await q<{ n: number }>("select count(*)::int as n from order_events where order_id=$1 and status='accepted'", [c6.orders[0].id]))[0].n);
  check("8 simultaneous 'accept' clicks: exactly one transition", ok(r8) === 1 && events8 === 1, `succeeded=${ok(r8)}, events=${events8}`);

  /* 9. payment racing a cancellation: final state must be consistent either way */
  let consistent = 0, paidCount = 0, failedCount = 0;
  for (let i = 0; i < 12; i++) {
    const pid = await product(3);
    const c = (await checkout(pid, 1)).rows[0].r as { group_id: string };
    await Promise.allSettled([
      db.pool.query("select capture_payment($1::uuid, $2::text, '{}'::jsonb)", [c.group_id, "pay_race_" + i]),
      db.pool.query("select release_group($1::uuid, 'failed')", [c.group_id]),
    ]);
    const [g] = await q<{ status: string }>("select status from order_groups where id=$1", [c.group_id]);
    const stock = await stockOf(pid);
    const orderStatuses = (await q<{ status: string }>("select status from orders where group_id=$1", [c.group_id])).map((o) => o.status);
    const paid = g.status === "paid" && stock === 2 && orderStatuses.every((s) => s === "placed");
    const failed = g.status === "failed" && stock === 3 && orderStatuses.every((s) => s === "cancelled");
    if (paid) paidCount++; if (failed) failedCount++; if (paid || failed) consistent++;
  }
  check("12 payment-vs-cancel races all end in a consistent state (paid with stock held, or failed with stock released)", consistent === 12, `paid=${paidCount}, failed=${failedCount}`);
  check("final ledger reconciles to zero after every race", (await recon()) === 0);
  const [neg] = await q<{ n: number }>("select count(*)::int as n from products where stock < 0");
  check("no product anywhere has negative stock", Number(neg.n) === 0);

  await db.stop();
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} concurrency checks passed`);
  process.exitCode = failed.length ? 1 : 0;
}
void main();
