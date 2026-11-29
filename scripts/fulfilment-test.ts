/**
 * The post-purchase seller lifecycle for real accounts on real PostgreSQL: accept / reject / pack / ship with tracking / deliver /
 * failed delivery / return-to-origin, independent fulfilment of two sellers in one customer order, the derived master status,
 * notifications, minimal address disclosure, refunds and ledger, and a seller who never accepts.   npm run fulfilment:test
 */
import { randomUUID } from "node:crypto";
import { startLocalPostgres } from "./lib/localpg";
import { withUser } from "../src/lib/db-user";
import { pgCheckout, pgMockPay } from "../src/modules/payments/pg";
import { sellerFulfil, sellerOrderList, sellerOrderDetail, friendlyError } from "../src/modules/fulfilment/pg";

const results: { name: string; pass: boolean }[] = [];
const check = (name: string, pass: boolean, detail?: string) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
const fails = async (p: Promise<unknown>, re?: RegExp) => { try { await p; return false; } catch (e) { return re ? re.test((e as Error).message) : true; } };
const buyerInfo = { name: "Asha Rao", phone: "9876543210", city: "Pune", pincode: "411045" };

async function main() {
  const db = await startLocalPostgres({ maxConnections: 30 });
  const sql = db.sql, pool = db.pool, q = sql.query;
  const mkUser = async (email: string) => { const id = randomUUID(); await q("insert into auth.users (id, aud, role, email) values ($1,'authenticated','authenticated',$2)", [id, email]); return id; };
  const [ua, ub, o1, o2, o3, staff] = [await mkUser("a@t.test"), await mkUser("b@t.test"), await mkUser("o1@t.test"), await mkUser("o2@t.test"), await mkUser("o3@t.test"), await mkUser("staff@t.test")];
  const shop = async (owner: string, name: string) => { const id = randomUUID(); await q("insert into vendors (id, owner_id, name, slug, status, commission_bps) values ($1,$2,$3,$4,'active',1000)", [id, owner, name, name.toLowerCase()]); return id; };
  const [v1, v2, v3] = [await shop(o1, "Alpha"), await shop(o2, "Beta"), await shop(o3, "Gamma")];
  await q("insert into shop_members (vendor_id, user_id, role) values ($1,$2,'staff')", [v1, staff]);
  const prod = async (v: string, title: string, price: number, stock: number) => { const id = randomUUID(); await q("insert into products (id, vendor_id, title, category, price_paise, mrp_paise, stock, status) values ($1,$2,$3,'home',$4,$4,$5,'live')", [id, v, title, price, stock]); return id; };
  const [p1, p2, p3] = [await prod(v1, "Alpha Lamp", 49900, 50), await prod(v2, "Beta Kurta", 129900, 50), await prod(v3, "Gamma Mug", 19900, 50)];
  const stock = async (id: string) => Number((await q<{ s: number }>("select stock as s from products where id=$1", [id]))[0].s);
  const claims = (sub: string) => ({ sub, role: "authenticated" });
  const recon = async () => Number((await q<{ d: number }>("select difference as d from ledger_reconciliation"))[0].d);
  let n = 0;
  /** Places and pays a checkout for `buyer` with one line per product; returns the group and the order id of each shop. */
  const place = async (buyer: string, lines: [string, number][]) => {
    const c = await pgCheckout(sql, { id: buyer }, { ...buyerInfo, address: `${++n} Fulfilment Road`, lines: lines.map(([productId, qty]) => ({ productId, qty })) });
    const groupId = (c.body as { groupId: string }).groupId;
    const paid = await pgMockPay(sql, { id: buyer }, { groupId, outcome: "success" }, { gatewayConfigured: false });
    if (paid.status !== 200) throw new Error("payment failed in setup");
    const rows = await q<{ id: string; vendor_id: string }>("select id, vendor_id from orders where group_id=$1", [groupId]);
    const by: Record<string, string> = {}; for (const r of rows) by[r.vendor_id] = r.id;
    return { groupId, by };
  };
  const call = async (user: string | null, fn: string, ...args: unknown[]) =>
    (await withUser(pool, user ? claims(user) : null, (c) => c.query(`select ${fn}(${args.map((_, i) => `$${i + 1}`).join(",")}) as r`, args))).rows[0].r;
  const status = async (order: string) => (await q<{ s: string }>("select status as s from orders where id=$1", [order]))[0].s;
  const master = (user: string, group: string) => call(user, "group_fulfilment", group) as Promise<string | null>;
  const notes = async (user: string) => (await withUser(pool, claims(user), (c) => c.query("select kind, title from notifications order by id"))).rows as { kind: string; title: string }[];

  /* ---------- a two-seller order: nothing stays "placed" without anyone knowing ---------- */
  const A1 = await place(ua, [[p1, 2], [p2, 1]]);
  const [x1, x2] = [A1.by[v1], A1.by[v2]];
  check("paying a two-seller order places one sub-order per seller", !!x1 && !!x2 && (await status(x1)) === "placed" && (await status(x2)) === "placed");
  check("the master order shows 'placed' while both sellers have yet to act", (await master(ua, A1.groupId)) === "placed");
  check("each shop's members are notified of the new order, the other shop's members are not", (await notes(o1)).some((x) => x.kind === "order_placed") && (await notes(staff)).some((x) => x.kind === "order_placed") && (await notes(o3)).length === 0);
  check("a seller sees only their own sub-order", (await withUser(pool, claims(o1), (c) => c.query("select id from orders"))).rows.map((r) => r.id).join() === x1);

  /* ---------- who may act ---------- */
  check("another shop's owner cannot accept the order (it looks like it does not exist)", await fails(call(o3, "seller_accept_order", x1), /order_not_found/));
  check("the customer cannot accept their own order as if they were the seller", await fails(call(ua, "seller_accept_order", x1), /order_not_found/));
  check("an anonymous caller cannot reach the seller functions", await fails(call(null, "seller_accept_order", x1), /permission denied/));
  check("an unknown order id is 'not found', same as someone else's", await fails(call(o1, "seller_accept_order", randomUUID()), /order_not_found/));
  check("a seller cannot touch the other seller's sub-order of the same customer order", await fails(call(o1, "seller_accept_order", x2), /order_not_found/));
  check("no one can write the status column directly", await fails(withUser(pool, claims(o1), (c) => c.query("update orders set status = 'delivered' where id = $1", [x1])), /permission denied/));
  check("the old client-callable transition can no longer ship or deliver (no shipment record)", await fails(call(o1, "advance_order", x1, "shipped"), /invalid_transition/));

  /* ---------- the happy path for seller 1 ---------- */
  check("packing before accepting is refused", await fails(call(o1, "seller_pack_order", x1), /invalid_transition:placed -> packed/));
  check("shipping before packing is refused", await fails(call(o1, "seller_ship_order", x1, "Delhivery", "DLV-100001"), /invalid_transition:placed -> shipped/));
  check("delivering before shipping is refused", await fails(call(o1, "seller_mark_delivered", x1), /invalid_transition:placed -> delivered/));
  const race = await Promise.allSettled([call(o1, "seller_accept_order", x1), call(staff, "seller_accept_order", x1), call(o1, "seller_accept_order", x1)]);
  check("three simultaneous accepts (owner, staff, owner again): exactly one wins, the rest see an invalid transition", race.filter((r) => r.status === "fulfilled").length === 1 && race.filter((r) => r.status === "rejected" && /invalid_transition/.test(String((r as PromiseRejectedResult).reason))).length === 2);
  check("the buyer was told the seller accepted", (await notes(ua)).some((x) => x.kind === "order_accepted"));
  check("accepting twice later is refused", await fails(call(o1, "seller_accept_order", x1), /invalid_transition:accepted -> accepted/));
  check("shipping an order that is only accepted is refused", await fails(call(o1, "seller_ship_order", x1, "Delhivery", "DLV-100001"), /invalid_transition:accepted -> shipped/));
  check("a staff member of the shop can pack", (await call(staff, "seller_pack_order", x1)) === "packed");
  check("shipping requires a carrier", await fails(call(o1, "seller_ship_order", x1, "", "DLV-100001"), /carrier_required/));
  check("shipping requires a plausible tracking number", await fails(call(o1, "seller_ship_order", x1, "Delhivery", "a b;c"), /tracking_invalid/));
  check("the other shop cannot ship it", await fails(call(o3, "seller_ship_order", x1, "Delhivery", "DLV-100001"), /order_not_found/));
  const ship = await call(o1, "seller_ship_order", x1, "Delhivery", "DLV-100001");
  check("shipping records one shipment with carrier and tracking number and moves the order to shipped", !!ship && (await status(x1)) === "shipped" && (await q<{ c: string; t: string; s: string }>("select carrier as c, tracking_number as t, status as s from shipments where order_id=$1", [x1]))[0].t === "DLV-100001");
  check("the buyer was told it shipped, with the tracking number in the note", (await withUser(pool, claims(ua), (c) => c.query("select body from notifications where kind = 'order_shipped'"))).rows[0]?.body?.includes("DLV-100001"));
  check("seller 1 shipped, seller 2 has not: the master order is 'partially_shipped'", (await master(ua, A1.groupId)) === "partially_shipped");
  check("someone else's master order looks like a missing one; anonymous callers are refused; the server connection can read it", (await master(ub, A1.groupId)) === null && await fails(call(null, "group_fulfilment", A1.groupId), /permission denied/) && (await q<{ s: string }>("select group_fulfilment($1) as s", [A1.groupId]))[0].s === "partially_shipped");

  /* ---------- tracking updates ---------- */
  check("a tracking update to an unsupported status is refused", await fails(call(o1, "seller_shipment_event", x1, "teleported"), /invalid_shipment_status/));
  check("the other shop cannot post tracking updates", await fails(call(o3, "seller_shipment_event", x1, "in_transit"), /order_not_found/));
  await call(o1, "seller_shipment_event", x1, "in_transit", "Reached Pune hub", "Pune");
  await call(o1, "seller_shipment_event", x1, "out_for_delivery", "With the courier");
  check("tracking events accumulate in order, and the buyer can read them", (await withUser(pool, claims(ua), (c) => c.query("select e.status from shipment_events e join shipments s on s.id=e.shipment_id where s.order_id = $1 order by e.id", [x1]))).rows.map((r) => r.status).join() === "in_transit,in_transit,out_for_delivery");
  check("the buyer was told the parcel is out for delivery", (await notes(ua)).some((x) => x.kind === "shipment_out_for_delivery"));
  check("a failed delivery attempt needs a reason", await fails(call(o1, "seller_shipment_event", x1, "failed_attempt"), /reason_required/));
  await call(o1, "seller_shipment_event", x1, "failed_attempt", "Nobody home", "Pune");
  check("a failed attempt keeps the order shipped, counts the attempt and notifies the buyer", (await status(x1)) === "shipped" && Number((await q<{ a: number }>("select attempts as a from shipments where order_id=$1", [x1]))[0].a) === 1 && (await notes(ua)).some((x) => x.kind === "shipment_failed_attempt"));
  await call(o1, "seller_shipment_event", x1, "out_for_delivery", "Second attempt");
  check("a second attempt succeeds: delivered", (await call(o1, "seller_mark_delivered", x1)) === "delivered" && (await status(x1)) === "delivered");
  check("the delivery time is recorded and the buyer is told", !!(await q<{ d: string }>("select delivered_at as d from shipments where order_id=$1", [x1]))[0].d && (await notes(ua)).some((x) => x.kind === "order_delivered"));
  check("a delivered order cannot be shipped, cancelled or tracked again", await fails(call(o1, "seller_shipment_event", x1, "in_transit"), /shipment_not_active/) && await fails(call(o1, "seller_reject_order", x1, "changed my mind"), /invalid_transition:delivered/) && await fails(call(o1, "seller_mark_delivered", x1), /invalid_transition/));
  check("the same tracking number cannot be reused for another parcel", await (async () => {
    const o = await place(ub, [[p1, 1]]); const id = o.by[v1];
    await call(o1, "seller_accept_order", id); await call(o1, "seller_pack_order", id);
    return fails(call(o1, "seller_ship_order", id, "Delhivery", "DLV-100001"), /tracking_already_used/);
  })());

  /* ---------- seller 2 rejects: independent of seller 1, refund + restock ---------- */
  const s2before = await stock(p2);
  check("rejecting needs a reason", await fails(call(o2, "seller_reject_order", x2, " "), /reason_required/));
  check("seller 1 cannot reject seller 2's order", await fails(call(o1, "seller_reject_order", x2, "no thanks"), /order_not_found/));
  check("seller 2 rejects: cancelled, stock back on the shelf", (await call(o2, "seller_reject_order", x2, "Out of stock at the warehouse")) === "cancelled" && (await stock(p2)) === s2before + 1);
  check("the rejection reverses the ledger entries and records who did it", Number((await q<{ n: number }>("select count(*)::int as n from ledger_entries where order_id=$1 and event_type='refund'", [x2]))[0].n) === 3 && Number((await q<{ n: number }>("select count(*)::int as n from audit_log where action='seller_reject_order' and target=$1 and actor=$2", [x2, o2]))[0].n) === 1);
  check("the buyer sees the cancellation with the seller's reason", (await withUser(pool, claims(ua), (c) => c.query("select body from notifications where kind='order_cancelled'"))).rows[0]?.body?.includes("Out of stock"));
  check("a rejected order cannot be accepted again", await fails(call(o2, "seller_accept_order", x2), /invalid_transition:cancelled/));
  check("seller 1 delivered, seller 2 cancelled: the master order is 'delivered' (the cancelled part is not 'pending')", (await master(ua, A1.groupId)) === "delivered");

  /* ---------- failed delivery -> return to origin ---------- */
  const R = await place(ua, [[p1, 3], [p3, 1]]);
  const [r1, r3] = [R.by[v1], R.by[v3]];
  for (const [o, id] of [[o1, r1], [o3, r3]] as const) { await call(o, "seller_accept_order", id); await call(o, "seller_pack_order", id); }
  await call(o1, "seller_ship_order", r1, "BlueDart", "BD-77001");
  check("with one seller shipped and the other packed, the master order is 'partially_shipped'", (await master(ua, R.groupId)) === "partially_shipped");
  check("return to origin before any failed delivery is refused", await fails(call(o1, "seller_mark_returned", r1), /return_requires_failed_delivery/));
  const p1stock = await stock(p1);
  await call(o1, "seller_shipment_event", r1, "failed_attempt", "Address not found");
  await call(o1, "seller_shipment_event", r1, "failed_attempt", "Phone unreachable");
  await call(o1, "seller_shipment_event", r1, "returning", "Courier returning the parcel");
  check("a returning parcel cannot be marked delivered", await fails(call(o1, "seller_mark_delivered", r1), /shipment_is_returning/));
  check("a returning parcel cannot go back to in transit", await fails(call(o1, "seller_shipment_event", r1, "in_transit"), /invalid_shipment_transition/));
  check("the buyer is told the parcel is being returned", (await notes(ua)).some((x) => x.kind === "shipment_returning"));
  check("the other shop cannot complete the return", await fails(call(o3, "seller_mark_returned", r1), /order_not_found/));
  check("the parcel is back: the order is refunded, the shipment closed, three ledger rows reverse the sale", (await call(o1, "seller_mark_returned", r1)) === "refunded" && (await status(r1)) === "refunded" && (await q<{ s: string }>("select status as s from shipments where order_id=$1", [r1]))[0].s === "returned" && Number((await q<{ n: number }>("select count(*)::int as n from ledger_entries where order_id=$1 and event_type='refund'", [r1]))[0].n) === 3);
  check("returned goods are not restocked automatically (they are inspected first)", (await stock(p1)) === p1stock);
  check("a refund cannot be issued twice", await fails(call(o1, "seller_mark_returned", r1), /invalid_transition:refunded/));
  check("the other seller's packed order is unaffected and the master order ignores the refunded part", (await status(r3)) === "packed" && (await master(ua, R.groupId)) === "packed");
  await call(o3, "seller_ship_order", r3, "India Post", "IP-5500123"); await call(o3, "seller_mark_delivered", r3);
  check("when the only live sub-order is delivered, the master order is 'delivered'", (await master(ua, R.groupId)) === "delivered");

  /* ---------- everything cancelled / refunded ---------- */
  const C = await place(ub, [[p1, 1], [p2, 1]]);
  await call(o1, "seller_reject_order", C.by[v1], "Cannot fulfil"); await call(o2, "seller_reject_order", C.by[v2], "Cannot fulfil");
  check("when every seller cancels, the master order is 'cancelled'", (await master(ub, C.groupId)) === "cancelled");
  const D = await place(ub, [[p1, 1], [p2, 1]]);
  await call(o1, "seller_accept_order", D.by[v1]);
  check("one accepted and one waiting: the master order is 'processing'", (await master(ub, D.groupId)) === "processing");

  /* ---------- customer cancellation interacts with seller progress ---------- */
  const E = await place(ua, [[p3, 1]]);
  await call(o3, "seller_accept_order", E.by[v3]);
  await withUser(pool, claims(ua), (c) => c.query("select buyer_cancel_order($1::uuid)", [E.by[v3]]));
  check("the customer cancels an accepted order: the seller is told, the order is cancelled", (await status(E.by[v3])) === "cancelled" && (await notes(o3)).some((x) => x.kind === "seller_order_cancelled"));
  const F = await place(ua, [[p3, 1]]);
  await call(o3, "seller_accept_order", F.by[v3]); await call(o3, "seller_pack_order", F.by[v3]);
  check("the customer can no longer cancel once the seller has packed", await fails(withUser(pool, claims(ua), (c) => c.query("select buyer_cancel_order($1::uuid)", [F.by[v3]])), /cannot_cancel/));
  check("but the seller can still cancel a packed order (damaged stock), with a refund", (await call(o3, "seller_reject_order", F.by[v3], "Item damaged while packing")) === "cancelled");

  /* ---------- minimal disclosure of the delivery address ---------- */
  const G = await place(ua, [[p1, 1]]); const g = G.by[v1];
  const before = await call(o1, "seller_order_shipping", g) as Record<string, string>;
  check("before accepting, a seller sees the name and city only (no street address, no phone)", before.city === "Pune" && !before.address && !before.phone);
  await call(o1, "seller_accept_order", g);
  const during = await call(o1, "seller_order_shipping", g) as Record<string, string>;
  check("once accepted the full address and phone are available to ship", during.address.endsWith("Fulfilment Road") && during.phone === "9876543210");
  check("the other shop cannot see the address at all", await fails(call(o3, "seller_order_shipping", g), /order_not_found/));
  check("a seller cannot read the buyer's group table directly (the street address stays behind the function)", (await withUser(pool, claims(o1), (c) => c.query("select 1 from order_groups"))).rowCount === 0);
  check("after delivery the street address and phone are withheld again", !(await call(o1, "seller_order_shipping", x1) as Record<string, string>).address);

  /* ---------- the seller dashboard query ---------- */
  const ov = (await withUser(pool, claims(o1), (c) => c.query("select * from seller_orders_overview()"))).rows as Record<string, unknown>[];
  check("the seller's order list holds only their own shop's paid orders", ov.length > 0 && ov.every((r) => r.vendor_id === v1) && !ov.some((r) => r.order_id === x2));
  check("the list gives the customer's first name and city, never the phone or street address", ov.every((r) => r.customer === "Asha") && ov.every((r) => !("phone" in r) && !("address" in r)) && !JSON.stringify(ov).includes("9876543210") && !JSON.stringify(ov).includes("Fulfilment Road"));
  check("the list carries tracking details for shipped orders and filters by status", ov.find((r) => r.order_id === x1)?.tracking_number === "DLV-100001" && (await withUser(pool, claims(o1), (c) => c.query("select 1 from seller_orders_overview(array['delivered'])"))).rows.length === ov.filter((r) => r.status === "delivered").length);
  check("an unpaid checkout never appears in a seller's list, not even as the cancelled order an abandoned checkout leaves behind", await (async () => {
    const c = await pgCheckout(sql, { id: ub }, { ...buyerInfo, address: "99 Unpaid Lane", lines: [{ productId: p1, qty: 1 }] });
    const gid = (c.body as { groupId: string }).groupId, listed = async () => (await withUser(pool, claims(o1), (cl) => cl.query("select 1 from seller_orders_overview() where order_id in (select id from orders where group_id = $1::uuid)", [gid]))).rowCount;
    const pending = await listed();
    await withUser(pool, claims(ub), (cl) => cl.query("select buyer_cancel_checkout($1::uuid)", [gid]));
    const afterAbandon = await listed();   // release_group leaves a 'cancelled' order behind: it was never paid, so it must stay hidden
    return pending === 0 && afterAbandon === 0 && (await q<{ s: string }>("select status as s from orders where group_id = $1", [gid]))[0].s === "cancelled";
  })());
  check("a customer or an anonymous visitor gets an empty list or a refusal, never someone's orders", (await withUser(pool, claims(ua), (c) => c.query("select 1 from seller_orders_overview()"))).rowCount === 0 && await fails(call(null, "seller_orders_overview"), /permission denied/));
  check("a single order can be fetched by id for the detail page, but only by its own shop and only when it was paid", (await withUser(pool, claims(o1), (c) => c.query("select 1 from seller_orders_overview(null, 1, $1::uuid)", [x1]))).rowCount === 1 && (await withUser(pool, claims(o3), (c) => c.query("select 1 from seller_orders_overview(null, 1, $1::uuid)", [x1]))).rowCount === 0 && (await withUser(pool, claims(o1), (c) => c.query("select 1 from seller_orders_overview(null, 1, $1::uuid)", [x2]))).rowCount === 0);
  check("tab counts match the list", (await withUser(pool, claims(o1), (c) => c.query("select status::text as s, n::int as n from seller_order_counts()"))).rows.every((r) => Number(r.n) === ov.filter((x) => x.status === r.s).length));

  /* ---------- who can read shipments ---------- */
  const visible = (user: string, order: string) => withUser(pool, claims(user), (c) => c.query("select 1 from shipments where order_id=$1", [order])).then((r) => r.rowCount);
  check("the buyer, the shop's team and admin can read a shipment; another buyer and another shop cannot", (await visible(ua, x1)) === 1 && (await visible(staff, x1)) === 1 && (await visible(ub, x1)) === 0 && (await visible(o3, x1)) === 0 && (await withUser(pool, { sub: randomUUID(), role: "authenticated", app_metadata: { role: "admin" } }, (c) => c.query("select 1 from shipments where order_id=$1", [x1]))).rowCount === 1);
  check("nobody can write shipments or events directly", await fails(withUser(pool, claims(o1), (c) => c.query("insert into shipments (order_id, carrier, tracking_number) values ($1,'X1','ZZZZ-1111')", [g])), /permission denied/) && await fails(withUser(pool, claims(ua), (c) => c.query("update shipments set status='delivered'")), /permission denied/));

  /* ---------- notifications ---------- */
  const before2 = (await notes(ub)).length;
  check("notifications are private: another user cannot read them or mark them read", (await withUser(pool, claims(o3), (c) => c.query("select 1 from notifications where user_id = $1", [ub]))).rowCount === 0 && (await call(o3, "mark_notifications_read")) >= 0 && (await withUser(pool, claims(ub), (c) => c.query("select 1 from notifications where read_at is not null"))).rowCount === 0 && before2 > 0);
  check("a user marks their own notifications read", Number(await call(ub, "mark_notifications_read")) === before2 && (await withUser(pool, claims(ub), (c) => c.query("select 1 from notifications where read_at is null"))).rowCount === 0);
  check("nobody can create or edit notifications directly", await fails(withUser(pool, claims(ua), (c) => c.query("insert into notifications (user_id, kind, title) values ($1,'x','y')", [ua])), /permission denied/));

  /* ---------- a seller who never accepts ---------- */
  const H = await place(ub, [[p1, 2]]); const h = H.by[v1];
  const J = await place(ub, [[p3, 1]]); const j = J.by[v3];
  await call(o3, "seller_accept_order", j);
  const stale = await place(ub, [[p3, 1]]); const st = stale.by[v3];
  await q("update order_events set at = now() - interval '3 days' where order_id = any($1::uuid[]) and status = 'placed'", [[h, j]]);
  const hStock = await stock(p1);
  check("only the server may run the expiry job", await fails(call(o1, "expire_unaccepted_orders", 48), /permission denied/));
  const expired = Number((await q<{ n: number }>("select expire_unaccepted_orders(48) as n"))[0].n);
  check("an order nobody accepted for 48 hours is cancelled and refunded automatically, restocked", expired === 1 && (await status(h)) === "cancelled" && (await stock(p1)) === hStock + 2);
  check("orders that were accepted in time or are recent are left alone", (await status(j)) === "accepted" && (await status(st)) === "placed");
  check("the buyer, the seller and the audit log record the automatic cancellation", (await notes(ub)).some((x) => x.kind === "order_cancelled") && (await notes(o1)).some((x) => x.kind === "seller_order_expired") && Number((await q<{ n: number }>("select count(*)::int as n from audit_log where action='order_expired_unaccepted' and target=$1", [h]))[0].n) === 1);
  check("running the expiry again changes nothing", Number((await q<{ n: number }>("select expire_unaccepted_orders(48) as n"))[0].n) === 0);

  /* ---------- the application layer that the pages and forms call ---------- */
  const M = await place(ua, [[p1, 1]]); const m = M.by[v1];
  const mc = claims(o1);
  const r0 = await sellerFulfil(pool, mc, "pack", { order: m });
  check("the app layer turns an invalid transition into a plain sentence (and echoes no SQL)", !r0.ok && /new, so it cannot be moved to packed/.test(r0.error) && !/invalid_transition|select |public\./.test(r0.error));
  check("a malformed or hostile order id never reaches the database", !(await sellerFulfil(pool, mc, "accept", { order: "1; drop table orders" })).ok && !(await sellerFulfil(pool, mc, "accept", { order: "" })).ok);
  check("another shop gets 'not found' in plain words", (await sellerFulfil(pool, claims(o3), "accept", { order: m })).ok === false && /not found in your shop/.test(((await sellerFulfil(pool, claims(o3), "accept", { order: m })) as { error: string }).error));
  const lists = await sellerOrderList(pool, mc, "new");
  check("the 'new' tab lists the order and the counts reflect it", lists.rows.some((r) => r.order_id === m) && lists.counts.new >= 1 && lists.rows.every((r) => r.status === "placed"));
  check("accept, pack, ship, track, deliver all work through the app layer", (await sellerFulfil(pool, mc, "accept", { order: m })).ok && (await sellerFulfil(pool, mc, "pack", { order: m })).ok && (await sellerFulfil(pool, mc, "ship", { order: m, carrier: "Delhivery", tracking: "APP-0001" })).ok && (await sellerFulfil(pool, mc, "track", { order: m, status: "in_transit", note: "Left the hub", location: "Pune" })).ok && (await sellerFulfil(pool, mc, "deliver", { order: m })).ok);
  const bad1 = await sellerFulfil(pool, mc, "ship", { order: m, carrier: "Delhivery", tracking: "APP-0002" });
  check("a finished order cannot be shipped again; the message says why", !bad1.ok && /is delivered, so it cannot be moved to shipped/.test(bad1.error));
  const det = await sellerOrderDetail(pool, mc, m);
  check("the detail view has items, the shipment, tracking events and a timeline, and the seller's own financial split", !!det && det.items.length === 1 && det.head.tracking_number === "APP-0001" && det.track.map((t) => t.status).join() === "in_transit,in_transit,delivered" && det.events.map((e) => e.status).join() === "placed,accepted,packed,shipped,delivered" && !!det.money && det.money.commission + det.money.payout === det.items[0].line);
  check("timestamps from the app layer are ISO strings, not Date objects (the pages sort and format them as text)", !!det && [det.head.created_at, ...det.events.map((e) => e.at), ...det.track.map((e) => e.at), ...lists.rows.map((r) => r.created_at)].every((x) => typeof x === "string" && !Number.isNaN(Date.parse(x))));
  check("the detail view withholds the street address and phone after delivery", !!det && !det.shipping.address && !det.shipping.phone && det.shipping.city === "Pune");
  check("another shop, an unpaid order, a missing order and a bad id all give 'nothing' for the detail view", (await sellerOrderDetail(pool, claims(o3), m)) === null && (await sellerOrderDetail(pool, mc, randomUUID())) === null && (await sellerOrderDetail(pool, mc, "nope")) === null);
  check("every database error code has a plain-language message and unknown errors are not echoed", ["order_not_found", "reason_required", "carrier_required", "tracking_invalid", "tracking_already_used", "shipment_not_active", "shipment_is_returning", "return_requires_failed_delivery", "invalid_shipment_status"].every((c) => !friendlyError(c).includes("_")) && friendlyError("relation \"orders\" does not exist at character 14") === "Something went wrong. Nothing was changed; please try again.");

  /* ---------- books ---------- */
  check("the ledger reconciles to zero after every sale, rejection, return and expiry", (await recon()) === 0);
  check("no product has negative stock", Number((await q<{ n: number }>("select count(*)::int as n from products where stock < 0"))[0].n) === 0);
  check("every order older than the SLA is in a terminal or progressing state, none is silently stuck in 'placed'", Number((await q<{ n: number }>("select count(*)::int as n from orders o where o.status='placed' and (select max(at) from order_events e where e.order_id=o.id and e.status='placed') < now() - interval '48 hours'"))[0].n) === 0);

  await db.stop();
  const bad = results.filter((r) => !r.pass);
  console.log(`\n${results.length - bad.length}/${results.length} fulfilment checks passed`);
  process.exitCode = bad.length ? 1 : 0;
}
void main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
