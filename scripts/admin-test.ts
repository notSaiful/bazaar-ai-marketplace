/**
 * Admin Control Centre on real PostgreSQL with real user claims: commission rules (effective dates, snapshots, append-only), the settlement lifecycle
 * (eligibility, four-eyes approval, confirmation posts the ledger, failure releases orders), admin read models (orders, detail, exceptions, privacy masking,
 * ledger, sellers, overview, commission report), reconciliation that detects tampering, and that no non-admin can call any of it.   npm run admin:test
 */
import { randomUUID } from "node:crypto";
import { startLocalPostgres } from "./lib/localpg";
import { withUser } from "../src/lib/db-user";
import { pgCheckout, pgMockPay } from "../src/modules/payments/pg";

const results: { name: string; pass: boolean }[] = [];
const check = (name: string, pass: boolean, detail?: string) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };

async function main() {
  const db = await startLocalPostgres({ maxConnections: 40 });
  const pool = db.pool, q = db.sql.query;
  const mkUser = async (email: string): Promise<string> => { const id = randomUUID(); await q("insert into auth.users (id, aud, role, email) values ($1,'authenticated','authenticated',$2)", [id, email]); return id; };
  const [oA, oB, oC, buyer1, buyer2, admin1, admin2] = [await mkUser("a@t.test"), await mkUser("b@t.test"), await mkUser("c@t.test"), await mkUser("buyer1@t.test"), await mkUser("buyer2@t.test"), await mkUser("admin1@t.test"), await mkUser("admin2@t.test")];
  const admins = new Set([admin1, admin2]);
  const shop = async (owner: string, name: string) => { const id = randomUUID(); await q("insert into vendors (id, owner_id, name, slug, status, commission_bps) values ($1,$2,$3,$4,'active',1000)", [id, owner, name, name.toLowerCase() + "-" + id.slice(0, 4)]); return id; };
  const [vA, vB, vC] = [await shop(oA, "Alpha"), await shop(oB, "Beta"), await shop(oC, "Gamma")];
  const prod = async (v: string, title: string, category: string, price = 100000) => (await q<{ id: string }>("insert into products (vendor_id, title, category, price_paise, mrp_paise, stock, status, images) values ($1,$2,$3,$4,$4,50,'live',array['/x.jpg']) returning id", [v, title, category, price]))[0].id;
  const [pA, pB, pC] = [await prod(vA, "Alpha diya", "home"), await prod(vB, "Beta shawl", "apparel"), await prod(vC, "Gamma tea", "food")];
  const cl = (sub: string) => ({ sub, role: "authenticated", ...(admins.has(sub) ? { app_metadata: { role: "admin" } } : {}) });
  const as = <T>(u: string | null, fn: (c: import("pg").PoolClient) => Promise<T>) => withUser(pool, u ? cl(u) : null, fn);
  const fn = async (u: string | null, name: string, ...args: unknown[]) => (await as(u, (c) => c.query(`select ${name}(${args.map((_, i) => `$${i + 1}`).join(",")}) as r`, args))).rows[0].r;
  const fails = async (p: Promise<unknown>, re?: RegExp) => { try { await p; return false; } catch (e) { return re ? re.test((e as Error).message) : true; } };
  const body = { name: "Asha Rao", phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045" };
  const buy = async (buyerId: string, lines: { productId: string; qty: number }[]) => {
    const co = await pgCheckout(db.sql, { id: buyerId }, { ...body, lines }); const g = (co.body as { groupId?: string }).groupId!;
    await pgMockPay(db.sql, { id: buyerId }, { groupId: g, outcome: "success" }, { gatewayConfigured: false });
    return { group: g, orders: (await q<{ id: string; vendor_id: string }>("select id, vendor_id from orders where group_id = $1 order by vendor_id", [g])) };
  };
  const bpsOf = async (order: string) => (await q<{ bps: number }>("select commission_bps as bps from order_items where order_id = $1", [order]))[0].bps;
  const rec = async () => (await fn(admin1, "admin_reconciliation")) as { checks: { check: string; bad: number }[] };
  const allClean = async () => (await rec()).checks.every((c) => Number(c.bad) === 0);

  /* ================= commission rules ================= */
  const first = await buy(buyer1, [{ productId: pA, qty: 2 }, { productId: pB, qty: 1 }, { productId: pC, qty: 3 }]);
  const oAid = first.orders.find((o) => o.vendor_id === vA)!.id, oBid = first.orders.find((o) => o.vendor_id === vB)!.id, oCid = first.orders.find((o) => o.vendor_id === vC)!.id;
  check("one checkout creates a master order and three seller orders at the platform rate", first.orders.length === 3 && (await bpsOf(oAid)) === 1000 && (await bpsOf(oBid)) === 1000);
  check("the books balance after a multi-seller payment", await allClean());
  check("a seller cannot create a commission rule", await fails(fn(oA, "admin_set_commission_rule", "platform", null, null, 100, null, "x"), /admin_only/));
  check("a customer cannot create a commission rule", await fails(fn(buyer1, "admin_set_commission_rule", "platform", null, null, 100, null, "x"), /admin_only/));
  await fn(admin1, "admin_set_commission_rule", "category", null, "apparel", 1500, null, "Apparel 15%");
  const second = await buy(buyer2, [{ productId: pB, qty: 1 }, { productId: pA, qty: 1 }]);
  const oB2 = second.orders.find((o) => o.vendor_id === vB)!.id, oA2 = second.orders.find((o) => o.vendor_id === vA)!.id;
  check("a new category rule applies to later orders only", (await bpsOf(oB2)) === 1500 && (await bpsOf(oA2)) === 1000 && (await bpsOf(oBid)) === 1000);
  check("the earlier order's commission snapshot is untouched by the rule change", Number((await q<{ c: string }>("select commission_paise::text as c from order_settlements where order_id = $1", [oBid]))[0].c) === 10000);
  await fn(admin1, "admin_set_commission_rule", "vendor", vB, null, 800, null, "Beta negotiated");
  const third = await buy(buyer2, [{ productId: pB, qty: 1 }]);
  check("a shop rule beats a category rule", (await bpsOf(third.orders[0].id)) === 800);
  await fn(admin1, "admin_set_commission_rule", "vendor_category", vB, "apparel", 600, null, "Beta apparel");
  const fourth = await buy(buyer2, [{ productId: pB, qty: 1 }]);
  check("a shop-and-category rule beats a shop rule", (await bpsOf(fourth.orders[0].id)) === 600);
  const tomorrow = new Date(Date.now() + 86400000).toISOString();
  await fn(admin1, "admin_set_commission_rule", "vendor_category", vB, "apparel", 2500, tomorrow, "Scheduled");
  const fifth = await buy(buyer2, [{ productId: pB, qty: 1 }]);
  check("a rule with a future effective date does not apply yet", (await bpsOf(fifth.orders[0].id)) === 600);
  check("the resolver answers for any date: tomorrow it is 25%", Number((await q<{ b: number }>("select commission_bps_for($1, 'apparel', now() + interval '2 days') as b", [vB]))[0].b) === 2500);
  check("a rule cannot be backdated", await fails(fn(admin1, "admin_set_commission_rule", "platform", null, null, 500, new Date(Date.now() - 86400000).toISOString(), "x"), /effective_date_in_past/));
  check("rates above 30% and unknown categories are refused", await fails(fn(admin1, "admin_set_commission_rule", "platform", null, null, 3500, null, "x"), /bad_rate/) && await fails(fn(admin1, "admin_set_commission_rule", "category", null, "no-such-cat", 500, null, "x"), /bad_category/));
  check("rules are append-only", await fails(q("update commission_rules set bps = 1"), /append-only/) && await fails(q("delete from commission_rules"), /append-only/));
  check("a shop created with its own rate gets a vendor rule automatically", await (async () => { const v = randomUUID(); await q("insert into vendors (id, owner_id, name, slug, status, commission_bps) values ($1,$2,'Rated','rated-x','active',1234)", [v, oA]); return Number((await q<{ b: number }>("select commission_bps_for($1, 'home') as b", [v]))[0].b) === 1234; })());
  check("every order still reconciles after rule changes", await allClean());

  /* ================= fulfilment, then settlements ================= */
  const run = (u: string, sql: string, args: unknown[]) => as(u, (c) => c.query(sql, args));
  for (const [u, o] of [[oA, oAid], [oA, oA2], [oB, oBid]] as const) {
    await run(u, "select seller_accept_order($1::uuid)", [o]); await run(u, "select seller_pack_order($1::uuid)", [o]);
    await run(u, "select seller_ship_order($1::uuid, 'Delhivery', $2)", [o, "TRK" + o.slice(0, 6)]); await run(u, "select seller_mark_delivered($1::uuid)", [o]);
  }
  check("independent sellers deliver independently; the third order stays placed", (await q<{ s: string }>("select status::text as s from orders where id = $1", [oCid]))[0].s === "placed");
  check("a shop with nothing delivered long enough has nothing eligible (7-day hold)", await fails(fn(admin1, "admin_create_settlement", vA), /nothing_eligible/));
  check("a seller cannot change finance settings or create settlements", await fails(fn(oA, "admin_set_finance_settings", 0, false), /admin_only/) && await fails(fn(oA, "admin_create_settlement", vA), /admin_only/));
  await fn(admin1, "admin_set_finance_settings", 0, true);
  const sid = await fn(admin1, "admin_create_settlement", vA) as string;
  const stl = (await q<{ amount_paise: string; order_count: number; status: string }>("select amount_paise::text, order_count, status::text from settlements where id = $1", [sid]))[0];
  const expected = Number((await q<{ s: string }>("select sum(payout_paise)::text as s from order_settlements where order_id = any($1)", [[oAid, oA2]]))[0].s);
  check("a settlement collects exactly the delivered, unsettled orders and moves no money", Number(stl.amount_paise) === expected && stl.order_count === 2 && stl.status === "pending_approval" && (await q("select 1 from ledger_entries where event_type = 'payout'")).length === 0);
  check("the same orders cannot be put into a second settlement", await fails(fn(admin1, "admin_create_settlement", vA), /nothing_eligible/));
  check("the requester cannot approve their own settlement (four eyes)", await fails(fn(admin1, "admin_approve_settlement", sid), /second_approver_required/));
  check("a seller cannot approve", await fails(fn(oA, "admin_approve_settlement", sid), /admin_only/));
  check("an unapproved settlement cannot be marked paid", await fails(fn(admin2, "admin_confirm_settlement_paid", sid, "manual_bank_transfer", "UTR1"), /wrong_state/));
  await fn(admin2, "admin_approve_settlement", sid);
  check("a second administrator approves", (await q<{ s: string }>("select status::text as s from settlements where id = $1", [sid]))[0].s === "approved");
  check("confirming payment needs a bank reference and a real mode", await fails(fn(admin2, "admin_confirm_settlement_paid", sid, "manual_bank_transfer", "  "), /reference_required/) && await fails(fn(admin2, "admin_confirm_settlement_paid", sid, "razorpay_magic", "X"), /bad_mode/));
  check("approving did not move money either", (await q("select 1 from ledger_entries where event_type = 'payout'")).length === 0);
  await fn(admin2, "admin_confirm_settlement_paid", sid, "manual_bank_transfer", "UTR-123456");
  check("confirmation books the payout in the ledger, settles the orders and records the reference", (await q("select 1 from ledger_entries where event_type = 'payout'")).length === 4 && (await q("select 1 from orders where id = any($1) and settled", [[oAid, oA2]])).length === 2 && (await q<{ r: string }>("select provider_ref as r from settlements where id = $1", [sid]))[0].r === "UTR-123456");
  check("confirming twice is refused (no double payout)", await fails(fn(admin2, "admin_confirm_settlement_paid", sid, "manual_bank_transfer", "UTR-123456"), /wrong_state/));
  check("the shop's payable balance is now zero and the books still balance", await allClean() && Number((await q<{ b: string }>("select coalesce(sum(credit_paise - debit_paise),0)::text as b from ledger_entries where account = 'seller_payable:' || $1", [vA]))[0].b) === 0);
  const sidB = await fn(admin1, "admin_create_settlement", vB) as string;
  await fn(admin2, "admin_fail_settlement", sidB, "Bank rejected the account details");
  check("a failed settlement needs a reason, books nothing and frees its orders", (await q("select 1 from ledger_entries where event_type = 'payout' and vendor_id = $1", [vB])).length === 0 && !!(await fn(admin1, "admin_create_settlement", vB)));
  check("a failed settlement cannot be revived", await fails(fn(admin2, "admin_approve_settlement", sidB), /wrong_state/));
  check("single-administrator mode is an explicit setting, audited", await (async () => { await fn(admin1, "admin_set_finance_settings", 0, false); const open = (await q<{ id: string }>("select id from settlements where vendor_id = $1 and status = 'pending_approval'", [vB]))[0].id; await fn(admin1, "admin_approve_settlement", open); return (await q("select 1 from audit_log where action like 'finance_settings:%'")).length >= 2; })());

  /* ================= read models ================= */
  const page = await fn(admin1, "admin_orders_page") as { total: number; rows: { id: string; flags: string[]; vendor: string; gross: number; commission: number; items: string }[] };
  check("the global order list covers every paid seller order", page.total === 8 && page.rows.length === 8);
  check("each row shows seller, items, gross and commission from the settlement record", page.rows.every((r) => r.vendor && r.items && r.gross > 0 && r.commission > 0));
  const pg1 = await fn(admin1, "admin_orders_page", null, null, null, null, "value", 1, 3) as { total: number; rows: { gross: number }[] };
  check("pagination and sorting work (3 per page, highest value first)", pg1.total === 8 && pg1.rows.length === 3 && pg1.rows[0].gross >= pg1.rows[1].gross && pg1.rows[1].gross >= pg1.rows[2].gross);
  check("filters: by seller, by status and by search text", (await fn(admin1, "admin_orders_page", null, null, vB) as { total: number }).total === 5 && (await fn(admin1, "admin_orders_page", null, "delivered") as { total: number }).total === 3 && (await fn(admin1, "admin_orders_page", "gamma") as { total: number }).total === 1 && (await fn(admin1, "admin_orders_page", "TRK" + oAid.slice(0, 6)) as { total: number }).total === 1);
  await q("update orders set created_at = now() - interval '2 days' where id = $1", [oCid]);
  const exc = await fn(admin1, "admin_orders_page", null, null, null, "unaccepted_24h") as { total: number; rows: { id: string }[] };
  check("an order nobody accepted for over 24 hours is flagged as an exception", exc.total === 1 && exc.rows[0].id === oCid);
  await q("update orders set status = 'shipped' where id = $1", [oBid]);   // simulate a stuck shipment for the flag logic only
  await q("update orders set status = 'delivered' where id = $1", [oBid]);
  const det = await fn(admin1, "admin_order_detail", oAid) as { order: { id: string }; group: { phone_masked: string; customer_name: string }; items: { commission_bps: number }[]; events: unknown[]; shipments: { tracking: string; events: unknown[] }[]; payments: unknown[]; ledger: unknown[]; settlements: { ref: string }[]; siblings: unknown[] };
  check("order detail shows the whole lifecycle: items with rate snapshot, events, shipment, payment, ledger, settlement and the sibling orders", det.order.id === oAid && det.items[0].commission_bps === 1000 && det.events.length >= 5 && det.shipments.length === 1 && det.shipments[0].tracking.startsWith("TRK") && det.payments.length === 1 && det.ledger.length >= 5 && det.settlements[0].ref === "UTR-123456" && det.siblings.length === 2);
  check("the customer's phone is masked and no address is shown", det.group.phone_masked === "XXXXXX3210" && !JSON.stringify(det).includes("14 Baner Road") && !JSON.stringify(det).includes("9876543210"));
  check("revealing contact details needs a reason", await fails(fn(admin1, "admin_reveal_contact", oAid, ""), /reason_required/));
  const reveal = await fn(admin1, "admin_reveal_contact", oAid, "Courier asked for the address") as { phone: string };
  check("revealing contact details works and is audited with the reason", reveal.phone === "9876543210" && (await q("select 1 from audit_log where action like 'contact_revealed:Courier%' and target = $1", [oAid])).length === 1);
  const led = await fn(admin1, "admin_ledger_overview") as { difference: number; entries: number; accounts: { account: string }[] };
  check("the ledger overview balances and lists the accounts", Number(led.difference) === 0 && led.entries > 20 && ["gateway_clearing", "platform_commission", "seller_payable", "bank_settlement"].every((a) => led.accounts.some((x) => x.account === a)));
  check("ledger entries page and filter by type and shop", (await fn(admin1, "admin_ledger_entries", "payout") as { total: number }).total === 4 && (await fn(admin1, "admin_ledger_entries", null, vA, null, 1, 5) as { rows: unknown[] }).rows.length === 5);
  const sellers = await fn(admin1, "admin_sellers_overview") as { id: string; gmv: number; commission: number; payable: number; orders: number; exceptions: number }[];
  const sA = sellers.find((s) => s.id === vA)!;
  const gmvA = Number((await q<{ g: string }>("select sum(gross_paise)::text as g from orders where vendor_id = $1 and status in ('placed','accepted','packed','shipped','delivered')", [vA]))[0].g);
  check("the seller overview's revenue, commission and payable come from the records", sA.gmv === gmvA && sA.orders === 2 && sA.payable === 0 && sellers.find((s) => s.id === vC)!.exceptions === 1);
  const ov = await fn(admin1, "admin_overview") as { gmv: number; commission: number; series: unknown[]; top_sellers: { name: string }[]; orders: Record<string, number>; sellers: Record<string, number>; open_settlements: { count: number } };
  const gmvAll = Number((await q<{ g: string }>("select sum(gross_paise)::text as g from orders where status in ('placed','accepted','packed','shipped','delivered')"))[0].g);
  check("the executive overview's GMV, commission and counts equal the order records", ov.gmv === gmvAll && ov.series.length === 14 && ov.top_sellers.length === 3 && ov.sellers.active === 4 && ov.open_settlements.count >= 1);
  const cr = await fn(admin1, "admin_commission_report", 6) as { by_category: { category: string; effective_bps: number }[]; by_month: { commission: number }[] };
  check("the commission report shows the effective rate per category from the snapshots", cr.by_category.some((c) => c.category === "apparel" && c.effective_bps < 1000) && cr.by_category.some((c) => c.category === "home" && c.effective_bps === 1000) && cr.by_month.length === 1);

  /* ================= privacy and authorization ================= */
  const names = ["admin_orders_page", "admin_ledger_overview", "admin_sellers_overview", "admin_overview", "admin_reconciliation"];
  check("a seller cannot call any admin read model", (await Promise.all(names.map((n) => fails(fn(oB, n), /admin_only|permission/)))).every(Boolean));
  check("a customer cannot call any admin read model", (await Promise.all(names.map((n) => fails(fn(buyer1, n), /admin_only|permission/)))).every(Boolean));
  check("a signed-out visitor cannot call them either", (await Promise.all(names.map((n) => fails(fn(null, n), /permission/)))).every(Boolean));
  check("a seller cannot read another shop's settlements or the rules table", (await as(oB, (c) => c.query("select id from settlements where vendor_id = $1", [vA]))).rows.length === 0 && (await as(oB, (c) => c.query("select id from commission_rules"))).rows.length === 0);
  check("a seller sees their own settlements", (await as(oA, (c) => c.query("select id from settlements where vendor_id = $1", [vA]))).rows.length === 1);

  /* ================= reconciliation detects tampering ================= */
  check("the database itself refuses an unbalanced ledger entry", await fails(q("insert into ledger_entries (event_id, event_type, account, debit_paise, credit_paise, order_id, vendor_id, memo) values ('evt_tamper','payout','seller_payable:' || $1::text, 5000, 0, $2::uuid, $1::uuid, 'tamper')", [vA, oAid]), /unbalanced/));
  await q("insert into ledger_entries (event_id, event_type, account, debit_paise, credit_paise, order_id, vendor_id, memo) values ('evt_tamper2','payout','seller_payable:' || $1::text, 5000, 0, $2::uuid, $1::uuid, 'unjustified'), ('evt_tamper2','payout','bank_settlement', 0, 5000, $2::uuid, $1::uuid, 'unjustified')", [vA, oAid]);
  const bad = (await rec()).checks.filter((c) => Number(c.bad) > 0);
  check("reconciliation reports the discrepancy when a balanced but unjustified entry is posted outside the functions", bad.length >= 1 && bad.some((x) => /payable balance/.test(x.check)), bad.map((b) => b.check).join(" | "));

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  await db.stop();
  process.exit(failed.length ? 1 : 0);
}
void main().catch((e) => { console.error(e); process.exit(1); });
