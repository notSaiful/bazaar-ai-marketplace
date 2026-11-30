/**
 * Coupons on real PostgreSQL: management permissions, validation, one shared pricing function for preview and checkout, allocation across sellers to the paisa,
 * platform- vs seller-funded accounting, limits under real concurrency, idempotent replays, redemption lifecycle, refunds, and reconciliation.   npm run coupons:test
 */
import { randomUUID } from "node:crypto";
import { startLocalPostgres } from "./lib/localpg";
import { withUser } from "../src/lib/db-user";

const results: { name: string; pass: boolean }[] = [];
const check = (name: string, pass: boolean, detail?: string) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };

async function main() {
  const db = await startLocalPostgres({ maxConnections: 60 });
  const pool = db.pool, q = db.sql.query;
  const mkUser = async (email: string): Promise<string> => { const id = randomUUID(); await q("insert into auth.users (id, aud, role, email) values ($1,'authenticated','authenticated',$2)", [id, email]); return id; };
  const [oA, oB, oC, admin1, ...buyers] = [await mkUser("a@t.test"), await mkUser("b@t.test"), await mkUser("c@t.test"), await mkUser("admin@t.test"), ...await Promise.all(Array.from({ length: 12 }, (_, i) => mkUser(`buyer${i}@t.test`)))];
  const shop = async (owner: string, name: string) => { const id = randomUUID(); await q("insert into vendors (id, owner_id, name, slug, status, commission_bps) values ($1,$2,$3,$4,'active',1000)", [id, owner, name, name.toLowerCase() + "-" + id.slice(0, 4)]); return id; };
  const [vA, vB, vC] = [await shop(oA, "Alpha"), await shop(oB, "Beta"), await shop(oC, "Gamma")];
  const prod = async (v: string, title: string, category: string, price: number, stock = 500) => (await q<{ id: string }>("insert into products (vendor_id, title, category, price_paise, mrp_paise, stock, status, images) values ($1,$2,$3,$4,$4,$5,'live',array['/x.jpg']) returning id", [v, title, category, price, stock]))[0].id;
  const [pA, pB, pC] = [await prod(vA, "Alpha diya", "home", 100000), await prod(vB, "Beta shawl", "apparel", 200000), await prod(vC, "Gamma tea", "food", 150001)];
  const cl = (sub: string) => ({ sub, role: "authenticated", ...(sub === admin1 ? { app_metadata: { role: "admin" } } : {}) });
  const as = <T>(u: string | null, fn: (c: import("pg").PoolClient) => Promise<T>) => withUser(pool, u ? cl(u) : null, fn);
  const fn = async (u: string | null, name: string, ...args: unknown[]) => (await as(u, (c) => c.query(`select ${name}(${args.map((_, i) => `$${i + 1}`).join(",")}) as r`, args))).rows[0].r;
  const fails = async (p: Promise<unknown>, re?: RegExp) => { try { await p; return false; } catch (e) { return re ? re.test((e as Error).message) : true; } };
  const addr = { name: "Asha", phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045" };
  const checkout = async (buyer: string, lines: { product_id: string; qty: number }[], coupon: string | null, key: string | null = null) =>
    (await q<{ r: { group_id: string; total: number; discount: number; orders: { id: string; vendor_id: string; gross: number; commission: number; payout: number; discount: number }[] } }>(
      "select create_checkout($1::jsonb, $2::jsonb, $3, $4) as r", [JSON.stringify({ ...addr, buyer_id: buyer }), JSON.stringify(lines), key, coupon]))[0].r;
  const pay = async (group: string) => (await q<{ ok: boolean }>("select capture_payment($1::uuid, $2, '{}'::jsonb) as ok", [group, "pay_" + group]))[0].ok;
  const cart = [{ product_id: pA, qty: 1 }, { product_id: pB, qty: 1 }, { product_id: pC, qty: 1 }];     // 1,000.00 + 2,000.00 + 1,500.01 = 4,500.01
  const clean = async () => ((await fn(admin1, "admin_reconciliation")) as { checks: { bad: number }[] }).checks.every((c) => Number(c.bad) === 0);
  const coupon = (u: string, vendor: string | null, data: Record<string, unknown>) => fn(u, "coupon_save", vendor, null, JSON.stringify(data)) as Promise<string>;

  /* ---------------- management ---------------- */
  const festive = await coupon(admin1, null, { code: "festive10", title: "Festival 10%", kind: "percent", value: 1000, min_order_paise: 50000, max_discount_paise: 30000, per_customer_limit: 5 });
  check("an administrator creates a platform coupon (codes are upper-cased)", !!festive && (await q<{ c: string }>("select code as c from coupons where id = $1", [festive]))[0].c === "FESTIVE10");
  check("a seller cannot create a platform coupon", await fails(coupon(oA, null, { code: "SNEAKY1", title: "Nope", kind: "percent", value: 1000 }), /admin_only/));
  check("a customer cannot create any coupon", await fails(coupon(buyers[0], vA, { code: "SNEAKY2", title: "Nope", kind: "percent", value: 1000 }), /shop_not_found/));
  const alpha = await coupon(oA, vA, { code: "ALPHA50", title: "Alpha ₹50 off", kind: "fixed", value: 5000, per_customer_limit: 5 });
  check("a shop owner creates their own coupon", !!alpha);
  check("a shop owner cannot create a coupon for another shop", await fails(coupon(oA, vB, { code: "STEAL123", title: "Steal", kind: "fixed", value: 100 }), /shop_not_found/));
  check("another seller cannot switch off or edit this shop's coupon", await fails(fn(oB, "coupon_set_active", alpha, false), /shop_not_found/) && await fails(fn(oB, "coupon_save", null, alpha, JSON.stringify({ title: "Hijack" })), /shop_not_found/));
  check("a seller cannot include another shop's product", await fails(coupon(oA, vA, { code: "BADPROD1", title: "Bad", kind: "fixed", value: 100, product_ids: [pB] }), /own products/));
  check("duplicate codes, silly percentages and bad dates are refused with field messages", await fails(coupon(admin1, null, { code: "FESTIVE10", title: "Again", kind: "percent", value: 500 }), /already in use/) && await fails(coupon(admin1, null, { code: "HUGE9999", title: "Huge", kind: "percent", value: 9500 }), /1% and 90%/) && await fails(coupon(admin1, null, { code: "TIMEWARP", title: "Warp", kind: "fixed", value: 100, starts_at: "2030-01-02T00:00:00Z", ends_at: "2030-01-01T00:00:00Z" }), /end must be after/));
  check("customers cannot read the coupons table", (await as(buyers[0], (c) => c.query("select id from coupons"))).rows.length === 0 && (await as(oB, (c) => c.query("select id from coupons"))).rows.length === 0 && (await as(oA, (c) => c.query("select id from coupons"))).rows.length === 1);

  /* ---------------- preview equals checkout ---------------- */
  const lines = cart.map((l) => ({ product_id: l.product_id, qty: l.qty }));
  const pv = await as(buyers[0], async (c) => (await c.query("select coupon_preview($1::jsonb, 'FESTIVE10') as r", [JSON.stringify(lines)])).rows[0].r) as { total: number; subtotal: number; discounts: number[]; per_vendor: Record<string, number>; funded_by: string };
  check("a 10% platform coupon is capped at its maximum (₹450.00 would be 10%, cap ₹300.00)", Number(pv.total) === 30000 && Number(pv.subtotal) === 450001 && pv.funded_by === "platform");
  check("the allocation adds up to exactly the discount, to the paisa", pv.discounts.reduce((a, b) => a + Number(b), 0) === 30000 && pv.discounts.every((d) => Number(d) > 0));
  const first = await checkout(buyers[0], cart, "festive10");
  check("the checkout applies exactly what the preview showed", Number(first.discount) === Number(pv.total) && Number(first.total) === 450001 - 30000 && first.orders.reduce((a, o) => a + Number(o.discount), 0) === 30000);
  check("each seller order is the discounted amount; the group total is what the customer pays", first.orders.reduce((a, o) => a + Number(o.gross), 0) === Number(first.total));
  const o1 = first.orders.find((o) => o.vendor_id === vA)!;
  check("platform-funded: commission is on the full price and the seller keeps the full payout", Number(o1.commission) === 10000 && Number(o1.payout) === Number(o1.gross) + Number(o1.discount) - 10000 && Number(o1.payout) === 90000);
  check("an order is not payable before payment and the redemption is only reserved", (await q<{ s: string }>("select status as s from coupon_redemptions where group_id = $1", [first.group_id]))[0].s === "reserved");
  check("payment captures at the discounted total and applies the redemption", await pay(first.group_id) && (await q<{ s: string }>("select status as s from coupon_redemptions where group_id = $1", [first.group_id]))[0].s === "applied" && Number((await q<{ a: string }>("select amount_paise::text as a from payments where group_id = $1", [first.group_id]))[0].a) === Number(first.total));
  check("the platform's discount is booked as promotional expense and the books balance", Number((await q<{ d: string }>("select coalesce(sum(debit_paise),0)::text as d from ledger_entries where account = 'platform_promo_expense'"))[0].d) === 30000 && await clean());
  check("coupon overview shows the redemption and the discount given", ((await fn(admin1, "coupon_overview", null)) as { redemptions: number; discount_given: number }[])[0].redemptions === 1 && ((await fn(admin1, "coupon_overview", null)) as { discount_given: number }[])[0].discount_given === 30000);

  /* ---------------- seller-funded and scoped coupons ---------------- */
  const second = await checkout(buyers[1], cart, "ALPHA50");
  const oa = second.orders.find((o) => o.vendor_id === vA)!, ob = second.orders.find((o) => o.vendor_id === vB)!;
  check("a seller coupon discounts only that shop's lines", Number(oa.discount) === 5000 && Number(ob.discount) === 0 && Number(second.discount) === 5000);
  check("seller-funded: commission is on the discounted price, so the seller bears it", Number(oa.gross) === 95000 && Number(oa.commission) === 9500 && Number(oa.payout) === 85500 && (await q<{ p: string }>("select platform_discount_paise::text as p from orders where id = $1", [oa.id]))[0].p === "0");
  await pay(second.group_id);
  check("a seller-funded discount creates no promotional expense", Number((await q<{ d: string }>("select coalesce(sum(debit_paise),0)::text as d from ledger_entries where account = 'platform_promo_expense'"))[0].d) === 30000 && await clean());
  const cat = await coupon(admin1, null, { code: "APPAREL15", title: "Apparel 15%", kind: "percent", value: 1500, categories: ["apparel"], per_customer_limit: 5 });
  const third = await checkout(buyers[2], cart, "APPAREL15");
  check("a category coupon discounts only lines in that category", Number(third.orders.find((o) => o.vendor_id === vB)!.discount) === 30000 && Number(third.orders.find((o) => o.vendor_id === vA)!.discount) === 0 && Number(third.discount) === 30000);
  void cat;

  /* ---------------- eligibility ---------------- */
  const oneCoupon = async (data: Record<string, unknown>, lines2 = cart, buyer = buyers[3]) => { const code = (data.code as string); await coupon(admin1, null, data); return checkout(buyer, lines2, code); };
  check("an unknown code is refused", await fails(checkout(buyers[3], cart, "NOSUCHCODE"), /coupon_not_found/));
  check("an expired coupon is refused", await fails((async () => { const id = await coupon(admin1, null, { code: "OLDONE12", title: "Old", kind: "fixed", value: 100, starts_at: new Date(Date.now() - 2 * 86400000).toISOString(), ends_at: new Date(Date.now() - 86400000).toISOString() }); void id; return checkout(buyers[3], cart, "OLDONE12"); })(), /coupon_expired/));
  check("a coupon that has not started is refused", await fails(oneCoupon({ code: "FUTURE12", title: "Future", kind: "fixed", value: 100, starts_at: new Date(Date.now() + 86400000).toISOString() }), /coupon_not_started/));
  const inactive = await coupon(admin1, null, { code: "PAUSED12", title: "Paused", kind: "fixed", value: 100 }); await fn(admin1, "coupon_set_active", inactive, false);
  check("a deactivated coupon is refused", await fails(checkout(buyers[3], cart, "PAUSED12"), /coupon_inactive/));
  check("a minimum order is enforced on the eligible items", await fails(oneCoupon({ code: "BIGONLY1", title: "Big only", kind: "fixed", value: 100, min_order_paise: 999999999 }), /coupon_min_order/));
  check("a coupon with nothing eligible in the cart is refused", await fails(checkout(buyers[3], [{ product_id: pA, qty: 1 }], "APPAREL15"), /coupon_not_applicable/));
  check("a seller coupon does not apply to another shop's cart", await fails(checkout(buyers[3], [{ product_id: pB, qty: 1 }], "ALPHA50"), /coupon_not_applicable/));
  check("a signed-out visitor cannot use a coupon", await fails(q("select create_checkout($1::jsonb, $2::jsonb, null, 'FESTIVE10')", [JSON.stringify(addr), JSON.stringify(lines)]), /sign_in_required/));
  check("a coupon can never make a checkout free: the customer always pays at least ₹1", await (async () => { await coupon(admin1, null, { code: "HUGEFIX1", title: "Huge fixed", kind: "fixed", value: 99999999, per_customer_limit: 5 }); const r = await checkout(buyers[3], [{ product_id: pA, qty: 1 }], "HUGEFIX1"); return Number(r.total) === 100; })().catch(() => false));

  /* ---------------- limits, concurrency, idempotency ---------------- */
  await coupon(admin1, null, { code: "ONEPERSON", title: "Once each", kind: "fixed", value: 1000, per_customer_limit: 1 });
  await checkout(buyers[4], cart, "ONEPERSON");
  check("a per-customer limit stops the same customer using it twice", await fails(checkout(buyers[4], cart, "ONEPERSON"), /coupon_user_limit/));
  check("another customer can still use it", !!(await checkout(buyers[5], cart, "ONEPERSON")));
  await coupon(admin1, null, { code: "LIMIT3ONLY", title: "Three only", kind: "fixed", value: 1000, total_limit: 3 });
  const attempts = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => checkout(buyers[6 + (i % 6)], [{ product_id: pA, qty: 1 }], "LIMIT3ONLY")));
  const won = attempts.filter((a) => a.status === "fulfilled").length;
  const redeemed = (await q<{ n: number }>("select count(*)::int as n from coupon_redemptions r join coupons c on c.id = r.coupon_id where c.code = 'LIMIT3ONLY' and r.status in ('reserved','applied')"))[0].n;
  check("10 simultaneous checkouts against a 3-use coupon redeem it exactly 3 times", won === 3 && redeemed === 3 && attempts.filter((a) => a.status === "rejected").every((a) => /coupon_exhausted|coupon_user_limit/.test(String((a as PromiseRejectedResult).reason))), `won=${won} redeemed=${redeemed}`);
  const key = "idem-" + randomUUID();
  await coupon(admin1, null, { code: "IDEMPOT1", title: "Idempotent", kind: "fixed", value: 500, total_limit: 5 });
  const r1 = await checkout(buyers[7], cart, "IDEMPOT1", key), r2 = await checkout(buyers[7], cart, "IDEMPOT1", key);
  check("replaying a checkout with the same idempotency key redeems once and returns the same checkout", r1.group_id === r2.group_id && (await q<{ n: number }>("select count(*)::int as n from coupon_redemptions r join coupons c on c.id = r.coupon_id where c.code = 'IDEMPOT1'"))[0].n === 1);
  await q("update order_groups set expires_at = now() - interval '1 minute' where id = $1", [r1.group_id]);
  await q("select expire_stale_groups()");
  check("an expired checkout releases its redemption so the coupon is available again", (await q<{ s: string }>("select status as s from coupon_redemptions where group_id = $1", [r1.group_id]))[0].s === "released" && !!(await checkout(buyers[7], cart, "IDEMPOT1")));
  check("books still balance after all of this", await clean());

  /* ---------------- refunds reverse the promotion ---------------- */
  const gross1 = Number(o1.gross);
  await q("select refund_order($1::uuid)", [o1.id]);
  const refunded = (await q<{ r: string }>("select refunded_paise::text as r from orders where id = $1", [o1.id]))[0].r;
  check("refunding an order returns exactly what the customer paid, not the list price", Number(refunded) === gross1 && gross1 < 100000);
  check("the refund reverses the commission, the payable and the promotional expense, and the books balance", Number((await q<{ d: string }>("select coalesce(sum(credit_paise),0)::text as d from ledger_entries where account = 'platform_promo_expense' and event_type = 'refund'"))[0].d) === Number(o1.discount) && await clean());
  check("an already refunded order cannot be refunded a second time", await fails(q("select refund_order($1::uuid)", [o1.id])));

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  await db.stop();
  process.exit(failed.length ? 1 : 0);
}
void main().catch((e) => { console.error(e); process.exit(1); });
