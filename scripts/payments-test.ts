/**
 * Checkout, payment and cancellation for real accounts on real PostgreSQL: tampering, double submits, other people's orders, the test gateway,
 * signed confirmation and webhooks, cancellation with refund and restock, partial cancellation of a multi-seller order.   npm run payments:test
 */
import { randomUUID } from "node:crypto";
import { startLocalPostgres } from "./lib/localpg";
import { withUser } from "../src/lib/db-user";
import { pgCheckout, pgConfirm, pgMockPay, pgWebhook } from "../src/modules/payments/pg";
import { postgresCommerce } from "../src/lib/commerce/postgres";
import { hmac } from "../src/lib/razorpay";

const results: { name: string; pass: boolean }[] = [];
const check = (name: string, pass: boolean, detail?: string) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
const fails = async (p: Promise<unknown>, re?: RegExp) => { try { await p; return false; } catch (e) { return re ? re.test((e as Error).message) : true; } };
const buyerInfo = { name: "Asha Rao", phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045" };

async function main() {
  const db = await startLocalPostgres({ maxConnections: 20 });
  const sql = db.sql, pool = db.pool, q = sql.query, commerce = postgresCommerce(sql);
  const mkUser = async (email: string) => { const id = randomUUID(); await q("insert into auth.users (id, aud, role, email) values ($1,'authenticated','authenticated',$2)", [id, email]); return id; };
  const [ua, ub, uo1, uo2] = [await mkUser("a@t.test"), await mkUser("b@t.test"), await mkUser("o1@t.test"), await mkUser("o2@t.test")];
  const shop = async (owner: string, name: string, bps: number) => { const id = randomUUID(); await q("insert into vendors (id, owner_id, name, slug, status, commission_bps) values ($1,$2,$3,$4,'active',$5)", [id, owner, name, name.toLowerCase(), bps]); return id; };
  const [v1, v2] = [await shop(uo1, "Alpha", 1000), await shop(uo2, "Beta", 1250)];
  const prod = async (v: string, title: string, price: number, stock: number) => { const id = randomUUID(); await q("insert into products (id, vendor_id, title, category, price_paise, mrp_paise, stock, status) values ($1,$2,$3,'home',$4,$4,$5,'live')", [id, v, title, price, stock]); return id; };
  const [p1, p2, p3] = [await prod(v1, "Alpha Lamp", 49900, 10), await prod(v2, "Beta Kurta", 129900, 10), await prod(v1, "Alpha Tray", 25000, 4)];
  const stock = async (id: string) => Number((await q<{ s: number }>("select stock as s from products where id=$1", [id]))[0].s);
  const A = { id: ua }, B = { id: ub };
  const claims = (sub: string) => ({ sub, role: "authenticated" });
  const recon = async () => Number((await q<{ d: number }>("select difference as d from ledger_reconciliation"))[0].d);

  /* ---------- checkout ---------- */
  const c1 = await pgCheckout(sql, A, { ...buyerInfo, lines: [{ productId: p1, qty: 2 }, { productId: p2, qty: 1 }], total: 1, price: 1 });
  const g1 = (c1.body as { groupId: string; total: number; sellers: number });
  check("a two-seller checkout makes one group with two seller orders, priced by the database (extra price/total fields from the browser are ignored)", c1.status === 200 && g1.sellers === 2 && g1.total === 2 * 49900 + 129900);
  check("stock is reserved atomically at checkout", (await stock(p1)) === 8 && (await stock(p2)) === 9);
  check("the group belongs to the signed-in buyer", (await q<{ b: string }>("select buyer_id as b from order_groups where id=$1", [g1.groupId]))[0].b === ua);
  const c1b = await pgCheckout(sql, A, { ...buyerInfo, lines: [{ productId: p2, qty: 1 }, { productId: p1, qty: 2 }] });
  check("a double click or retry returns the same checkout and reserves stock once", (c1b.body as { groupId: string }).groupId === g1.groupId && (await stock(p1)) === 8);
  check("the same cart by another customer is a separate checkout", (await pgCheckout(sql, B, { ...buyerInfo, lines: [{ productId: p3, qty: 1 }] })).status === 200);
  check("a bad form is refused before touching stock", (await pgCheckout(sql, A, { ...buyerInfo, name: "", lines: [{ productId: p1, qty: 1 }] })).status === 400 && (await pgCheckout(sql, A, { ...buyerInfo, lines: [{ productId: p1, qty: 0 }] })).status === 400 && (await pgCheckout(sql, A, { ...buyerInfo, lines: [] })).status === 400);
  check("an undeliverable pincode is refused", (await pgCheckout(sql, A, { ...buyerInfo, pincode: "190001", lines: [{ productId: p1, qty: 1 }] })).status === 409);
  check("a hostile or unknown product id is harmless (409, nothing dropped)", (await pgCheckout(sql, A, { ...buyerInfo, lines: [{ productId: "x'; drop table products;--", qty: 1 }] })).status === 409 && Number((await q<{ n: number }>("select count(*)::int as n from products"))[0].n) === 3);
  check("a quantity above stock is clamped to what is left, never oversold", (await (async () => { const r = await pgCheckout(sql, A, { ...buyerInfo, lines: [{ productId: p3, qty: 50 }], address: "99 Other Street" }); return r.status === 200 && (await stock(p3)) === 0; })()));
  await q("update products set stock = 4 where id = $1", [p3]);

  /* ---------- addresses ---------- */
  await pgCheckout(sql, A, { ...buyerInfo, saveAddress: "on", lines: [{ productId: p1, qty: 1 }], address: "1 Saved Lane" });
  await pgCheckout(sql, A, { ...buyerInfo, saveAddress: "on", lines: [{ productId: p1, qty: 1 }, { productId: p3, qty: 1 }], address: "1 Saved Lane" });
  const saved = await q<{ n: number; d: number }>("select count(*)::int as n, count(*) filter (where is_default)::int as d from addresses where user_id = $1", [ua]);
  check("an address is saved once, and the first one becomes the default", Number(saved[0].n) === 1 && Number(saved[0].d) === 1);
  check("addresses are private: another customer cannot read or edit them", (await withUser(pool, claims(ub), (c) => c.query("select 1 from addresses"))).rowCount === 0 && (await withUser(pool, claims(ub), (c) => c.query("update addresses set city = 'X'"))).rowCount === 0);
  check("a customer can read their own saved address", (await withUser(pool, claims(ua), (c) => c.query("select line1 from addresses"))).rows[0]?.line1 === "1 Saved Lane");

  /* ---------- the labelled test gateway ---------- */
  const g1id = g1.groupId;
  check("another customer cannot pay my order (not found)", (await pgMockPay(sql, B, { groupId: g1id, outcome: "success" }, { gatewayConfigured: false })).status === 404);
  check("the test gateway is refused outright while real Razorpay keys exist", (await pgMockPay(sql, A, { groupId: g1id, outcome: "success" }, { gatewayConfigured: true })).status === 403 && (await q<{ s: string }>("select status as s from order_groups where id=$1", [g1id]))[0].s === "pending_payment");
  const pay1 = await pgMockPay(sql, A, { groupId: g1id, outcome: "success" }, { gatewayConfigured: false });
  check("the buyer pays in test mode: orders are placed and the ledger is written (3 rows per seller order)", pay1.status === 200 && (await q<{ n: number }>("select count(*)::int as n from ledger_entries where order_id in (select id from orders where group_id=$1)", [g1id]))[0].n == 6);
  const pay1b = await pgMockPay(sql, A, { groupId: g1id, outcome: "success" }, { gatewayConfigured: false });
  check("paying twice (double click) is idempotent: no duplicate ledger entries", pay1b.status === 200 && (pay1b.body as { duplicate?: boolean }).duplicate === true && Number((await q<{ n: number }>("select count(*)::int as n from ledger_entries where order_id in (select id from orders where group_id=$1)", [g1id]))[0].n) === 6);
  const beforeFail = await stock(p1);
  const c2 = (await pgCheckout(sql, A, { ...buyerInfo, lines: [{ productId: p1, qty: 1 }], address: "5 Fail Road" })).body as { groupId: string };
  const heldDuring = await stock(p1);
  await pgMockPay(sql, A, { groupId: c2.groupId, outcome: "failure" }, { gatewayConfigured: false });
  check("a failed payment releases the reserved stock (held while pending, back after)", heldDuring === beforeFail - 1 && (await stock(p1)) === beforeFail && (await q<{ s: string }>("select status as s from order_groups where id=$1", [c2.groupId]))[0].s === "failed");
  check("a failed checkout cannot later be paid", (await pgMockPay(sql, A, { groupId: c2.groupId, outcome: "success" }, { gatewayConfigured: false })).status === 409);
  const c2b = await pgCheckout(sql, A, { ...buyerInfo, lines: [{ productId: p1, qty: 1 }], address: "5 Fail Road" });
  check("retrying the same cart after a failure starts a fresh checkout", c2b.status === 200 && (c2b.body as { groupId: string }).groupId !== c2.groupId);
  await pgMockPay(sql, A, { groupId: (c2b.body as { groupId: string }).groupId, outcome: "success" }, { gatewayConfigured: false });

  /* ---------- signed confirmation and webhooks (real keys configured) ---------- */
  process.env.RAZORPAY_KEY_ID = "rzp_test_dummy"; process.env.RAZORPAY_KEY_SECRET = "key_secret_dummy"; process.env.RAZORPAY_WEBHOOK_SECRET = "whsec_dummy";
  try {
    const cheap = (await pgCheckout(sql, A, { ...buyerInfo, lines: [{ productId: p3, qty: 1 }], address: "7 Cheap Street" }, { createGatewayOrder: async () => ({ id: "order_CHEAP" }) })).body as { groupId: string; total: number };
    const dear = (await pgCheckout(sql, A, { ...buyerInfo, lines: [{ productId: p2, qty: 2 }], address: "8 Dear Street" }, { createGatewayOrder: async () => ({ id: "order_DEAR" }) })).body as { groupId: string; total: number };
    check("the gateway order id is stored with the checkout", (await q<{ r: string }>("select razorpay_order_id as r from order_groups where id=$1", [dear.groupId]))[0].r === "order_DEAR");
    const sigCheap = hmac("order_CHEAP|pay_cheap", "key_secret_dummy");
    check("a valid signature from a cheap order cannot capture a different, dearer checkout", (await pgConfirm(sql, A, { groupId: dear.groupId, razorpay_order_id: "order_CHEAP", razorpay_payment_id: "pay_cheap", razorpay_signature: sigCheap })).status === 400 && (await q<{ s: string }>("select status as s from order_groups where id=$1", [dear.groupId]))[0].s === "pending_payment");
    check("a forged signature is rejected", (await pgConfirm(sql, A, { groupId: cheap.groupId, razorpay_order_id: "order_CHEAP", razorpay_payment_id: "pay_cheap", razorpay_signature: "0".repeat(64) })).status === 400);
    check("another customer cannot confirm my payment even with a valid signature", (await pgConfirm(sql, B, { groupId: cheap.groupId, razorpay_order_id: "order_CHEAP", razorpay_payment_id: "pay_cheap", razorpay_signature: sigCheap })).status === 400);
    check("the buyer's genuine confirmation captures their checkout", (await pgConfirm(sql, A, { groupId: cheap.groupId, razorpay_order_id: "order_CHEAP", razorpay_payment_id: "pay_cheap", razorpay_signature: sigCheap })).status === 200);
    const evt = (extra: object, order = "order_DEAR", id = "pay_dear") => JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id, order_id: order, notes: { group_id: dear.groupId }, ...extra } } } });
    const forged = evt({ amount: dear.total });
    check("a webhook signed with the public demo secret is rejected", (await pgWebhook(sql, forged, hmac(forged, "demo_webhook_secret"))).status === 401);
    const low = evt({ amount: dear.total - 1 }); const noAmt = evt({}); const other = evt({ amount: dear.total }, "order_ATTACKER");
    check("wrong amount, missing amount and a different gateway order are all rejected, and nothing is captured", (await pgWebhook(sql, low, hmac(low, "whsec_dummy"))).status === 400 && (await pgWebhook(sql, noAmt, hmac(noAmt, "whsec_dummy"))).status === 400 && (await pgWebhook(sql, other, hmac(other, "whsec_dummy"))).status === 400 && (await q<{ s: string }>("select status as s from order_groups where id=$1", [dear.groupId]))[0].s === "pending_payment");
    const good = evt({ amount: dear.total });
    check("the genuine signed event captures once; a duplicate is acknowledged without a second posting", (await pgWebhook(sql, good, hmac(good, "whsec_dummy"))).status === 200 && (await pgWebhook(sql, good, hmac(good, "whsec_dummy"))).status === 200 && Number((await q<{ n: number }>("select count(*)::int as n from ledger_entries where order_id in (select id from orders where group_id=$1)", [dear.groupId]))[0].n) === 3);
    const unknown = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_x", amount: 1, notes: { group_id: randomUUID() } } } } });
    check("an event for an unknown order is refused", (await pgWebhook(sql, unknown, hmac(unknown, "whsec_dummy"))).status === 404);
  } finally { delete process.env.RAZORPAY_KEY_ID; delete process.env.RAZORPAY_KEY_SECRET; delete process.env.RAZORPAY_WEBHOOK_SECRET; }

  await q("update products set stock = 20"); // abandoned pending checkouts above still hold stock; start the cancellation section from a clean shelf
  /* ---------- cancellation: buyer cancels one seller's order of a multi-seller purchase ---------- */
  const orders = (await q<{ id: string; v: string; s: string }>("select id, vendor_id as v, status as s from orders where group_id=$1 order by vendor_id", [g1id]));
  const oAlpha = orders.find((o) => o.v === v1)!.id, oBeta = orders.find((o) => o.v === v2)!.id;
  const stockBefore = await stock(p1);
  check("another customer cannot cancel my order (indistinguishable from not found)", await fails(withUser(pool, claims(ub), (c) => c.query("select buyer_cancel_order($1::uuid)", [oAlpha])), /order_not_found/));
  check("an anonymous caller cannot cancel", await fails(withUser(pool, null, (c) => c.query("select buyer_cancel_order($1::uuid)", [oAlpha]))));
  await withUser(pool, claims(ua), (c) => c.query("select buyer_cancel_order($1::uuid)", [oAlpha]));
  const after = await q<{ s: string; r: number }>("select status as s, refunded_paise::float8 as r from orders where id=$1", [oAlpha]);
  check("cancelling a placed order marks it cancelled and records the full refund", after[0].s === "cancelled" && Number(after[0].r) === 2 * 49900);
  check("the cancelled items go back on sale", (await stock(p1)) === stockBefore + 2);
  check("the refund reverses commission and payout in the ledger (3 refund rows) and the books still balance", Number((await q<{ n: number }>("select count(*)::int as n from ledger_entries where event_id = $1", ["evt_refund_" + oAlpha]))[0].n) === 3 && (await recon()) === 0);
  check("the cancellation is audited with the buyer's identity", (await q<{ a: string }>("select actor::text as a from audit_log where action = 'order_cancelled_by_buyer' and target = $1", [oAlpha]))[0]?.a === ua);
  check("the other seller's order in the same purchase is untouched (partial cancellation)", (await q<{ s: string }>("select status as s from orders where id=$1", [oBeta]))[0].s === "placed" && (await q<{ s: string }>("select status as s from order_groups where id=$1", [g1id]))[0].s === "paid");
  check("cancelling twice is refused and posts nothing more", await fails(withUser(pool, claims(ua), (c) => c.query("select buyer_cancel_order($1::uuid)", [oAlpha])), /cannot_cancel/) && Number((await q<{ n: number }>("select count(*)::int as n from ledger_entries where event_id = $1", ["evt_refund_" + oAlpha]))[0].n) === 3);
  await commerce.advanceOrder(oBeta, "accepted", v2);
  check("an accepted order can still be cancelled", (await withUser(pool, claims(ua), (c) => c.query("select buyer_cancel_order($1::uuid)", [oBeta]))).rowCount === 1);
  const c3 = (await pgCheckout(sql, A, { ...buyerInfo, lines: [{ productId: p3, qty: 2 }], address: "3 Pack Street" })).body as { groupId: string };
  await pgMockPay(sql, A, { groupId: c3.groupId, outcome: "success" }, { gatewayConfigured: false });
  const o3 = (await q<{ id: string }>("select id from orders where group_id=$1", [c3.groupId]))[0].id;
  await commerce.advanceOrder(o3, "accepted", v1); await commerce.advanceOrder(o3, "packed", v1);
  check("once the seller has packed it, the customer can no longer cancel (they would request a return)", await fails(withUser(pool, claims(ua), (c) => c.query("select buyer_cancel_order($1::uuid)", [o3])), /cannot_cancel:packed/));
  const c4 = (await pgCheckout(sql, A, { ...buyerInfo, lines: [{ productId: p3, qty: 1 }], address: "4 Abandon Road" })).body as { groupId: string };
  const s4 = await stock(p3);
  check("another customer cannot abandon my checkout", await fails(withUser(pool, claims(ub), (c) => c.query("select buyer_cancel_checkout($1::uuid)", [c4.groupId])), /order_not_found/));
  await withUser(pool, claims(ua), (c) => c.query("select buyer_cancel_checkout($1::uuid)", [c4.groupId]));
  check("abandoning an unpaid checkout releases its stock at once", (await stock(p3)) === s4 + 1 && (await q<{ s: string }>("select status as s from order_groups where id=$1", [c4.groupId]))[0].s === "failed");
  check("a paid checkout cannot be abandoned this way (it must be cancelled per order)", await fails(withUser(pool, claims(ua), (c) => c.query("select buyer_cancel_checkout($1::uuid)", [c3.groupId])), /cannot_cancel/));
  check("the ledger reconciles to zero after all of it", (await recon()) === 0);
  check("no product has negative stock", Number((await q<{ n: number }>("select count(*)::int as n from products where stock < 0"))[0].n) === 0);

  await db.stop();
  const bad = results.filter((r) => !r.pass);
  console.log(`\n${results.length - bad.length}/${results.length} payment checks passed`);
  process.exitCode = bad.length ? 1 : 0;
}
void main().catch((e) => { console.error("FAILED:", e); process.exitCode = 1; });
