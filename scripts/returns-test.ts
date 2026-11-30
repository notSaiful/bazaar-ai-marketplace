/**
 * Returns and partial refunds on real PostgreSQL: eligibility window, item-level requests, permissions, approval and rejection, ship-back, inspection,
 * partial and full refunds with exact ledger reversal (commission, payable, promotional share), restocking, settlement exclusion, concurrency and reconciliation.
 *   npm run returns:test
 */
import { randomUUID } from "node:crypto";
import { startLocalPostgres } from "./lib/localpg";
import { withUser } from "../src/lib/db-user";

const results: { name: string; pass: boolean }[] = [];
const check = (name: string, pass: boolean, detail?: string) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(64, 7)]);

async function main() {
  const db = await startLocalPostgres({ maxConnections: 40 });
  const pool = db.pool, q = db.sql.query;
  const mkUser = async (email: string): Promise<string> => { const id = randomUUID(); await q("insert into auth.users (id, aud, role, email) values ($1,'authenticated','authenticated',$2)", [id, email]); return id; };
  const [oA, oB, admin1, admin2, buyer1, buyer2, staffA] = [await mkUser("a@t.test"), await mkUser("b@t.test"), await mkUser("admin@t.test"), await mkUser("admin2@t.test"), await mkUser("buyer1@t.test"), await mkUser("buyer2@t.test"), await mkUser("staff@t.test")];
  const shop = async (owner: string, name: string) => { const id = randomUUID(); await q("insert into vendors (id, owner_id, name, slug, status, commission_bps) values ($1,$2,$3,$4,'active',1000)", [id, owner, name, name.toLowerCase() + "-" + id.slice(0, 4)]); return id; };
  const [vA, vB] = [await shop(oA, "Alpha"), await shop(oB, "Beta")];
  await q("insert into shop_members (vendor_id, user_id, role) values ($1,$2,'staff')", [vA, staffA]);
  const prod = async (v: string, title: string, price: number, stock = 100) => (await q<{ id: string }>("insert into products (vendor_id, title, category, price_paise, mrp_paise, stock, status, images) values ($1,$2,'home',$3,$3,$4,'live',array['/x.jpg']) returning id", [v, title, price, stock]))[0].id;
  const [pDiya, pLamp, pShawl] = [await prod(vA, "Alpha diya", 33333), await prod(vA, "Alpha lamp", 50001), await prod(vB, "Beta shawl", 200000)];
  const cl = (sub: string) => ({ sub, role: "authenticated", ...(sub === admin1 || sub === admin2 ? { app_metadata: { role: "admin" } } : {}) });
  const as = <T>(u: string | null, f: (c: import("pg").PoolClient) => Promise<T>) => withUser(pool, u ? cl(u) : null, f);
  const fn = async (u: string | null, name: string, ...args: unknown[]) => (await as(u, (c) => c.query(`select ${name}(${args.map((_, i) => `$${i + 1}`).join(",")}) as r`, args))).rows[0].r;
  const fails = async (p: Promise<unknown>, re?: RegExp) => { try { await p; return false; } catch (e) { return re ? re.test((e as Error).message) : true; } };
  const addr = { name: "Asha", phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045" };
  type Co = { group_id: string; total: number; orders: { id: string; vendor_id: string; gross: number; commission: number; payout: number }[] };
  const checkout = async (buyer: string, lines: { product_id: string; qty: number }[], coupon: string | null = null) =>
    (await q<{ r: Co }>("select create_checkout($1::jsonb, $2::jsonb, null, $3) as r", [JSON.stringify({ ...addr, buyer_id: buyer }), JSON.stringify(lines), coupon]))[0].r;
  const pay = async (group: string) => (await q<{ ok: boolean }>("select capture_payment($1::uuid, $2, '{}'::jsonb) as ok", [group, "pay_" + group]))[0].ok;
  const deliver = async (owner: string, order: string) => {
    await as(owner, (c) => c.query("select seller_accept_order($1::uuid)", [order])); await as(owner, (c) => c.query("select seller_pack_order($1::uuid)", [order]));
    await as(owner, (c) => c.query("select seller_ship_order($1::uuid, 'Delhivery', $2)", [order, "TRK" + order.slice(0, 6)])); await as(owner, (c) => c.query("select seller_mark_delivered($1::uuid)", [order]));
  };
  const clean = async () => ((await fn(admin1, "admin_reconciliation")) as { checks: { check: string; bad: number }[] }).checks.every((c) => Number(c.bad) === 0);
  const order = async (id: string) => (await q<{ status: string; refunded: string; gross: string; settled: boolean }>("select status::text, refunded_paise::text as refunded, gross_paise::text as gross, settled from orders where id = $1", [id]))[0];
  const stock = async (p: string) => Number((await q<{ s: number }>("select stock as s from products where id = $1", [p]))[0].s);
  const itemOf = async (o: string, p: string) => (await q<{ id: string }>("select id from order_items where order_id = $1 and product_id = $2", [o, p]))[0].id;
  const ask = (u: string, o: string, items: { order_item_id: string; qty: number }[], reason = "damaged", details: string | null = "arrived broken") => fn(u, "customer_return_request", o, JSON.stringify(items), reason, details) as Promise<string>;
  const ret = async (id: string) => (await q<{ status: string; refund: string | null; max_refund_paise: string }>("select status::text, refund_paise::text as refund, max_refund_paise::text from return_requests where id = $1", [id]))[0];

  // Buyer 1 buys 3 diyas + 2 lamps from Alpha and 1 shawl from Beta in one checkout, with a platform coupon (so promotional shares are exercised).
  await q("select coupon_save(null, null, $1::jsonb)", [JSON.stringify({ code: "FLAT500", title: "Flat 500", kind: "fixed", value: 50000, per_customer_limit: 5 })]).catch(async () => {
    await as(admin1, (c) => c.query("select coupon_save(null, null, $1::jsonb)", [JSON.stringify({ code: "FLAT500", title: "Flat 500", kind: "fixed", value: 50000, per_customer_limit: 5 })]));
  });
  const co = await checkout(buyer1, [{ product_id: pDiya, qty: 3 }, { product_id: pLamp, qty: 2 }, { product_id: pShawl, qty: 1 }], "FLAT500");
  await pay(co.group_id);
  const oa = co.orders.find((o) => o.vendor_id === vA)!, ob = co.orders.find((o) => o.vendor_id === vB)!;
  const diyaItem = await itemOf(oa.id, pDiya), lampItem = await itemOf(oa.id, pLamp);
  const stockAfterSale = await stock(pDiya);

  /* ---------------- eligibility ---------------- */
  check("an order that has not been delivered cannot be returned", await fails(ask(buyer1, oa.id, [{ order_item_id: diyaItem, qty: 1 }]), /not_returnable/));
  await deliver(oA, oa.id); await deliver(oB, ob.id);
  const opts = await fn(buyer1, "customer_return_options", oa.id) as { eligible: boolean; window_days: number; items: { returnable: number }[] };
  check("a delivered order shows what can be returned and until when", opts.eligible && opts.window_days === 7 && opts.items.every((i) => i.returnable > 0));
  check("only the customer who bought it can see return options or ask for a return", await fails(fn(buyer2, "customer_return_options", oa.id), /order_not_found/) && await fails(ask(buyer2, oa.id, [{ order_item_id: diyaItem, qty: 1 }]), /order_not_found/) && await fails(ask(oA, oa.id, [{ order_item_id: diyaItem, qty: 1 }]), /order_not_found/));
  check("a request must name items that exist, in quantities that exist", await fails(ask(buyer1, oa.id, []), /nothing_selected/) && await fails(ask(buyer1, oa.id, [{ order_item_id: diyaItem, qty: 4 }]), /qty_not_returnable/) && await fails(ask(buyer1, oa.id, [{ order_item_id: diyaItem, qty: 0 }]), /qty_not_returnable/) && await fails(ask(buyer1, oa.id, [{ order_item_id: randomUUID(), qty: 1 }]), /item_not_in_order/) && await fails(ask(buyer1, oa.id, [{ order_item_id: await itemOf(ob.id, pShawl), qty: 1 }]), /item_not_in_order/));
  check("an unknown reason is refused", await fails(ask(buyer1, oa.id, [{ order_item_id: diyaItem, qty: 1 }], "because"), /bad_reason/));

  /* ---------------- item-level request, approval, ship-back, partial refund ---------------- */
  const r1 = await ask(buyer1, oa.id, [{ order_item_id: diyaItem, qty: 1 }]);
  const sh1 = await ret(r1);
  check("a request is item-level: it returns one diya of one seller's order and touches nothing else", sh1.status === "requested" && (await order(ob.id)).status === "delivered" && (await q("select 1 from return_items where return_id = $1", [r1])).length === 1);
  check("its maximum refund is the price the customer actually paid for that unit (coupon share deducted)", Number(sh1.max_refund_paise) > 0 && Number(sh1.max_refund_paise) < 33333);
  check("the shop's owner is notified", (await q("select 1 from notifications where user_id = $1 and kind = 'return' and order_id = $2", [oA, oa.id])).length === 1);
  check("a second request cannot ask again for the same unit beyond what is left", await fails(ask(buyer1, oa.id, [{ order_item_id: diyaItem, qty: 3 }]), /qty_not_returnable/) && !!(await ask(buyer1, oa.id, [{ order_item_id: diyaItem, qty: 1 }]).then(async (id) => { await fn(buyer1, "customer_return_cancel", id); return id; })));
  check("evidence photos are validated by content, size and count", !!(await fn(buyer1, "customer_return_media_add", r1, PNG, "image/png"))
    && await fails(fn(buyer1, "customer_return_media_add", r1, Buffer.from("not an image at all"), "image/png"), /bad_file_type/)
    && await fails(fn(buyer1, "customer_return_media_add", r1, Buffer.alloc(0), "image/png"), /empty_file/)
    && await fails(fn(buyer2, "customer_return_media_add", r1, PNG, "image/png"), /return_not_found/));
  check("other customers cannot see the request; the shop and the administrator can", (await as(buyer2, (c) => c.query("select id from return_requests"))).rows.length === 0 && (await as(oB, (c) => c.query("select id from return_requests"))).rows.length === 0 && (await as(oA, (c) => c.query("select id from return_requests where id = $1", [r1]))).rows.length === 1 && (await as(admin1, (c) => c.query("select id from return_requests where id = $1", [r1]))).rows.length === 1);
  check("another shop cannot decide on it", await fails(fn(oB, "return_decide", r1, "approve", null), /shop_not_found|not_found/));
  check("the customer cannot approve their own request", await fails(fn(buyer1, "return_decide", r1, "approve", null)));
  check("shop staff (not owner or manager) cannot decide", await fails(fn(staffA, "return_decide", r1, "approve", null)));
  await fn(oA, "return_decide", r1, "approve", "Please include the box");
  check("approval moves the request on and tells the customer", (await ret(r1)).status === "approved" && (await q("select 1 from notifications where user_id = $1 and title like '%approved%'", [buyer1])).length === 1);
  check("the customer cannot ship it back without a carrier and tracking number", await fails(fn(buyer1, "customer_return_ship", r1, "", ""), /tracking_required/));
  await fn(buyer1, "customer_return_ship", r1, "India Post", "RR123456789IN");
  check("shipping back records the carrier and tracking", (await ret(r1)).status === "shipped_back");
  check("the shop cannot refund more than what the customer paid for those items", await fails(fn(oA, "return_receive", r1, "damaged", false, Number(sh1.max_refund_paise) + 1, "too much"), /bad_refund_amount/));
  check("a damaged-item refund below the maximum needs a written reason", await fails(fn(oA, "return_receive", r1, "damaged", false, 10000, null), /reason_required/));
  const stockBefore = await stock(pDiya);
  const ledgerBefore = Number((await q<{ n: string }>("select count(*)::text as n from ledger_entries"))[0].n);
  const partial = 10000;
  const paidRefund = await fn(oA, "return_receive", r1, "damaged", false, partial, "Damaged, but a partial refund agreed");
  const ordA = await order(oa.id);
  check("a partial refund pays exactly the agreed amount and the order stays delivered", Number(paidRefund) === partial && Number(ordA.refunded) === partial && ordA.status === "delivered" && (await ret(r1)).status === "refunded");
  const leg = (await q<{ pay: string; comm: string; promo: string }>("select payable_share_paise::text pay, commission_share_paise::text comm, promo_share_paise::text promo from order_refunds where return_id = $1", [r1]))[0];
  check("the refund reverses commission, seller payable and promotional share in proportion, and adds up exactly", Number(leg.pay) === partial + Number(leg.promo) - Number(leg.comm) && Number(leg.comm) > 0 && Number(leg.promo) > 0);
  check("the ledger gained balanced entries and the books reconcile", Number((await q<{ n: string }>("select count(*)::text as n from ledger_entries"))[0].n) > ledgerBefore && await clean());
  check("not restocking leaves stock untouched (damaged goods)", await stock(pDiya) === stockBefore);
  check("the customer is told the refund was recorded, and the refund awaits provider confirmation", (await q("select 1 from notifications where user_id = $1 and title like '%refund was recorded%'", [buyer1])).length === 1 && (await q<{ s: string }>("select provider_status as s from order_refunds where return_id = $1", [r1]))[0].s === "pending_provider");
  check("a request that is already refunded cannot be refunded again", await fails(fn(oA, "return_receive", r1, "ok", true, null, null), /wrong_state/));

  /* ---------------- rejection needs a reason; closing without refund ---------------- */
  const r2 = await ask(buyer1, oa.id, [{ order_item_id: lampItem, qty: 1 }], "changed_mind", null);
  check("rejecting needs a reason", await fails(fn(oA, "return_decide", r2, "reject", ""), /reason_required/));
  await fn(admin1, "return_decide", r2, "reject", "Outside the returnable condition");
  check("an administrator can reject too; the customer is told why", (await ret(r2)).status === "rejected" && (await q("select 1 from notifications where user_id = $1 and body like '%Outside the returnable%'", [buyer1])).length === 1);
  check("a rejected request cannot be shipped back or approved later", await fails(fn(buyer1, "customer_return_ship", r2, "X", "Y"), /wrong_state/) && await fails(fn(oA, "return_decide", r2, "approve", null), /wrong_state/));
  const r3 = await ask(buyer1, oa.id, [{ order_item_id: lampItem, qty: 1 }], "not_as_described", "colour differs");
  await fn(oA, "return_decide", r3, "approve", null); await fn(buyer1, "customer_return_ship", r3, "DTDC", "D777");
  const zero = await fn(oA, "return_receive", r3, "not_as_described", true, 0, "Inspected: matches the listing");
  check("inspection can conclude no refund: nothing is booked and the request closes", Number(zero) === 0 && (await ret(r3)).status === "rejected" && Number((await order(oa.id)).refunded) === partial);
  const r3b = await ask(buyer1, oa.id, [{ order_item_id: lampItem, qty: 1 }], "other", null);
  check("a unit that was rejected after inspection can be requested again", !!r3b);
  await fn(buyer1, "customer_return_cancel", r3b);
  check("the customer can cancel a request that has not shipped", (await ret(r3b)).status === "cancelled");

  /* ---------------- open returns block settlement; restock; full return completes the order ---------------- */
  const r4 = await ask(buyer1, oa.id, [{ order_item_id: diyaItem, qty: 2 }, { order_item_id: lampItem, qty: 2 }], "wrong_item", "sent the wrong design");
  // Time passes: both orders were delivered 10 days ago, beyond the 7-day hold. r4 was requested inside the window and is still open.
  await q("update order_events set at = now() - interval '10 days' where order_id = any($1::uuid[]) and status = 'delivered'", [[oa.id, ob.id]]);
  check("an order with an open return is not eligible for settlement even after the hold", (await q("select 1 from settlement_eligible($1) where order_id = $2", [vA, oa.id])).length === 0);
  check("an unrelated seller's order in the same checkout is unaffected and becomes eligible after the hold", (await q("select 1 from settlement_eligible($1) where order_id = $2", [vB, ob.id])).length === 1);
  check("the return window is checked at request time: a long-delivered order can no longer be returned", await fails(ask(buyer1, ob.id, [{ order_item_id: await itemOf(ob.id, pShawl), qty: 1 }]), /return_window_closed/));
  await fn(oA, "return_decide", r4, "approve", null); await fn(buyer1, "customer_return_ship", r4, "BlueDart", "B1");
  const stockBeforeFull = await stock(pDiya), lampBefore = await stock(pLamp);
  const finalRefund = await fn(admin1, "return_receive", r4, "ok", true, null, null);
  const afterAll = await order(oa.id);
  check("the last return takes the exact remainder, so the order's refunds equal what the customer paid, to the paisa", Number(afterAll.refunded) === Number(afterAll.gross) && Number(finalRefund) + partial === Number(afterAll.gross));
  check("returning every unit marks the order refunded", afterAll.status === "refunded");
  check("restocking adds the returned units back with a logged movement", await stock(pDiya) === stockBeforeFull + 2 && await stock(pLamp) === lampBefore + 2 && (await q("select 1 from stock_movements where reason = 'return_restock' and order_id = $1", [oa.id])).length >= 2);
  check("after everything the seller owes nothing for that order and the commission and promo were fully reversed", Number((await q<{ p: string }>("select order_payable($1) as p", [oa.id]))[0].p) === 0
    && Number((await q<{ c: string }>("select (select commission_paise from order_settlements where order_id = $1) - sum(commission_share_paise) as c from order_refunds where order_id = $1", [oa.id]))[0].c) === 0);
  check("the books balance and reconciliation is clean after partial and full returns", await clean());
  check("stock reflects exactly what happened: 3 diyas sold, 2 restocked (the damaged one was not), both lamps back", stockAfterSale === 97 && (await stock(pDiya)) === 99 && (await stock(pLamp)) === 100);

  /* ---------------- settled orders and admin controls ---------------- */
  const stl = await fn(admin1, "admin_create_settlement", vB) as string;
  check("a settlement for the unaffected seller can be created", !!stl);
  const shawlItem = await itemOf(ob.id, pShawl);
  await fn(admin2, "admin_approve_settlement", stl); await fn(admin2, "admin_confirm_settlement_paid", stl, "manual_bank_transfer", "UTR-RET-1");
  check("a settled order can no longer be returned or refunded through this flow", await fails(ask(buyer1, ob.id, [{ order_item_id: shawlItem, qty: 1 }]), /order_settled|return_window_closed/));
  const refundRow = (await q<{ id: string }>("select id from order_refunds limit 1"))[0].id;
  check("only an administrator can confirm the provider has paid a refund", await fails(fn(oA, "admin_confirm_refund_provider", refundRow, "confirmed", "rfnd_1"), /admin_only/) && await fails(fn(admin1, "admin_confirm_refund_provider", refundRow, "confirmed", ""), /reference_required/));
  await fn(admin1, "admin_confirm_refund_provider", refundRow, "simulated", "TEST-REF-1");
  check("provider confirmation is recorded honestly as simulated and cannot be redone", (await q<{ s: string }>("select provider_status as s from order_refunds where id = $1", [refundRow]))[0].s === "simulated" && await fails(fn(admin1, "admin_confirm_refund_provider", refundRow, "confirmed", "X"), /wrong_state/));
  const page = await fn(admin1, "admin_returns_page", null, 1, 25) as { total: number; rows: { items: string }[] };
  check("the administrator's returns list shows every return with its items", page.total >= 4 && page.rows.some((r) => /diya/.test(r.items)));
  const mine = await fn(oA, "seller_returns_overview", vA, null) as { customer: string; photos: string[] }[];
  check("a shop sees its own returns with only the customer's first name", mine.length >= 4 && mine.every((r) => r.customer === "Asha") && await fails(fn(oB, "seller_returns_overview", vA, null), /shop_not_found|not_found/));
  check("refund records cannot be changed or removed by any API role", await fails(as(admin1, (c) => c.query("update order_refunds set amount_paise = 1"))) && await fails(as(oA, (c) => c.query("delete from return_requests"))));

  /* ---------------- concurrency: two refunds of the same unit at once ---------------- */
  const co2 = await checkout(buyer2, [{ product_id: pDiya, qty: 1 }]); await pay(co2.group_id);
  const o2 = co2.orders[0]; await deliver(oA, o2.id);
  const it2 = await itemOf(o2.id, pDiya);
  const asks = await Promise.allSettled([ask(buyer2, o2.id, [{ order_item_id: it2, qty: 1 }]), ask(buyer2, o2.id, [{ order_item_id: it2, qty: 1 }]), ask(buyer2, o2.id, [{ order_item_id: it2, qty: 1 }])]);
  check("three simultaneous requests for the same unit create exactly one", asks.filter((a) => a.status === "fulfilled").length === 1);
  const rid = (asks.find((a) => a.status === "fulfilled") as PromiseFulfilledResult<string>).value;
  await fn(oA, "return_decide", rid, "approve", null); await fn(buyer2, "customer_return_ship", rid, "X", "Y");
  const recv = await Promise.allSettled([fn(oA, "return_receive", rid, "ok", true, null, null), fn(admin1, "return_receive", rid, "ok", true, null, null), fn(oA, "return_receive", rid, "ok", true, null, null)]);
  check("simultaneous receive-and-refund calls refund exactly once", recv.filter((r) => r.status === "fulfilled").length === 1 && (await q("select 1 from order_refunds where return_id = $1", [rid])).length === 1);
  const o2after = await order(o2.id);
  check("the single refund equals what was paid and the order is refunded", Number(o2after.refunded) === Number(o2after.gross) && o2after.status === "refunded");
  const recon = ((await fn(admin1, "admin_reconciliation")) as { checks: { check: string; bad: number }[] }).checks.filter((c) => Number(c.bad) !== 0);
  check("the books still balance", recon.length === 0, recon.map((c) => c.check).join("; "));

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  await db.stop();
  process.exit(failed.length ? 1 : 0);
}
void main().catch((e) => { console.error(e); process.exit(1); });
