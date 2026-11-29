/**
 * The post-purchase lifecycle in a real browser with REAL accounts on PostgreSQL: a customer buys from two sellers; each seller (a separate
 * signed-in account) accepts, packs, ships with tracking, updates tracking, reports a failed delivery, delivers, rejects or receives a returned
 * parcel; the customer watches the master order and tracking change and gets notifications. Also: other people's orders, phone layout.
 *   npm run e2e:fulfilment   (needs npm run build first)
 */
import { chromium, type Page } from "playwright-core";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, openSync } from "node:fs";
import { createServer } from "node:net";
import * as S from "../src/lib/store";
import { startAuthStack } from "./lib/authstack";
import { seedPostgres } from "./lib/seed";
import { postgresCommerce } from "../src/lib/commerce/postgres";

const results: [boolean, string][] = [];
const ok = (name: string, cond: boolean, extra = "") => { results.push([cond, name]); console.log(cond ? "PASS" : "FAIL", name, extra); };
const freePort = () => new Promise<number>((res, rej) => { const s = createServer(); s.unref(); s.on("error", rej); s.listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
const SHOTS = process.env.SHOTS_DIR ?? "/tmp/bazaar-shots-fulfilment"; mkdirSync(SHOTS, { recursive: true });
const PW = "correct-horse-1";

async function main() {
  if (!existsSync(".next/BUILD_ID")) throw new Error("Run npm run build first");
  S.resetDemo();
  const port = await freePort(), BASE = `http://localhost:${port}`;
  const stack = await startAuthStack({ siteUrl: BASE });
  const { sellerIds, productIds } = await seedPostgres(stack.pg.sql);
  const q = stack.pg.sql.query;
  const env = { ...process.env, PORT: String(port), AUTH_MODE: "supabase", SUPABASE_URL: stack.supabaseUrl, SUPABASE_PUBLISHABLE_KEY: stack.anonKey, DATABASE_URL: stack.pg.url, SITE_URL: BASE, SHARED_STATE: "off", AI_PROVIDER: "mock" };
  mkdirSync(".local/logs", { recursive: true });
  const log = openSync(".local/logs/app-e2e-fulfilment.log", "w");
  const app: ChildProcess = spawn("node_modules/.bin/next", ["start", "-p", String(port)], { env, stdio: ["ignore", log, log] });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + "/", { redirect: "manual" })).status < 500) break; } catch { /* not up */ } await new Promise((r) => setTimeout(r, 500)); }
    const errors: string[] = [];
    const open = async (viewport = { width: 1280, height: 900 }) => {
      const ctx = await browser.newContext({ viewport }); const page = await ctx.newPage();
      page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
      page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|favicon/i.test(m.text())) errors.push("console: " + m.text()); });
      return { ctx, page };
    };
    const text = async (p: Page) => { await p.waitForLoadState("networkidle").catch(() => {}); return (await p.locator("body").innerText()).replace(/\s+/g, " "); };
    const account = async (email: string, name: string) => {
      await fetch(`${stack.authUrl}/signup`, { method: "POST", headers: { "content-type": "application/json", apikey: stack.anonKey }, body: JSON.stringify({ email, password: PW, data: { full_name: name } }) });
      const mail = await stack.mail.waitFor((m) => m.to.includes(email));
      await fetch(/https?:\/\/[^\s"'<>]+verify[^\s"'<>]+/.exec(mail.body)![0].replace(/&amp;/g, "&"), { redirect: "manual" });
      return (await q<{ id: string }>("select id from auth.users where email = $1", [email]))[0].id;
    };
    const signIn = async (p: Page, email: string) => { await p.goto(BASE + "/login"); await p.fill("input[name=email]", email); await p.fill("input[name=password]", PW); await p.getByRole("button", { name: /^Sign in$/ }).click(); await p.getByRole("button", { name: "Sign out" }).waitFor({ timeout: 20000 }); };
    const acted = async (p: Page, click: () => Promise<unknown>) => { const before = p.url(); await click(); await p.waitForURL((u) => u.toString() !== before && /[?&](msg|err)=/.test(u.toString()), { timeout: 20000 }); return text(p); };

    // Real accounts: two shop owners and a customer. The shops are the demo catalogue's first two sellers, now owned by these accounts.
    const live = S.liveProducts();
    const diya = live.find((p) => p.title === "Brass Diya Set of 6")!;
    const other = live.find((p) => p.sellerId !== diya.sellerId && p.stock > 3)!;
    const [maya, omar, asha] = [await account("maya@example.com", "Maya Rao"), await account("omar@example.com", "Omar Khan"), await account("asha@example.com", "Asha Rao")];
    await account("kiran@example.com", "Kiran Das");   // a second customer, used to prove order isolation
    for (const [uid, demoSeller] of [[maya, diya.sellerId], [omar, other.sellerId]] as const) {
      const vid = sellerIds.get(demoSeller)!;
      await q("update vendors set owner_id = $1 where id = $2", [uid, vid]);
      await q("insert into shop_members (vendor_id, user_id, role) values ($1,$2,'owner') on conflict (vendor_id, user_id) do nothing", [vid, uid]);
    }
    const vMaya = sellerIds.get(diya.sellerId)!, vOmar = sellerIds.get(other.sellerId)!;
    const addToCart = async (p: Page, id: string, name: string) => { await p.goto(`${BASE}/product/${id}`); await p.getByRole("button", { name: "Add to cart" }).first().click(); await p.getByRole("dialog", { name: "Shopping cart" }).getByText(name).first().waitFor({ timeout: 15000 }); };

    /* ---- the customer buys from two sellers in the browser ---- */
    const cust = await open(); await signIn(cust.page, "asha@example.com");
    await addToCart(cust.page, productIds.get(diya.id)!, diya.title); await addToCart(cust.page, productIds.get(other.id)!, other.title);
    await cust.page.goto(`${BASE}/checkout`); await cust.page.locator("#name").waitFor();
    await cust.page.fill("#name", "Asha Rao"); await cust.page.fill("#phone", "9876543210"); await cust.page.fill("#address", "14 Baner Road"); await cust.page.fill("#city", "Pune"); await cust.page.fill("#pincode", "411045");
    await cust.page.getByRole("button", { name: /Continue/ }).click(); await cust.page.waitForURL(/\/pay\/[0-9a-f-]{36}/);
    await cust.page.getByRole("button", { name: /^Pay ₹/ }).click(); await cust.page.waitForURL(/\/account\/orders\/[0-9a-f-]{36}\?paid=1/);
    const groupId = cust.page.url().split("/orders/")[1].split("?")[0];
    const orderOf = async (vendor: string, group = groupId) => (await q<{ id: string }>("select id from orders where group_id = $1 and vendor_id = $2", [group, vendor]))[0].id;
    const [oMaya, oOmar] = [await orderOf(vMaya), await orderOf(vOmar)];
    let t = await text(cust.page);
    ok("the customer's order is paid and placed with both sellers", /Payment received/.test(t) && /placed/i.test(t) && t.includes(diya.title) && t.includes(other.title));

    /* ---- seller 1 (Maya): sees the order, is alerted, accepts, packs, ships ---- */
    const sm = await open(); await signIn(sm.page, "maya@example.com");
    await sm.page.goto(BASE + "/seller/orders"); t = await text(sm.page);
    ok("the seller lands on the New tab with the order, the customer's first name and city, and no street address or phone", t.includes(diya.title) && /Asha(,)?\s+Pune/.test(t) && !/Baner Road|9876543210/.test(t) && !t.includes(other.title));
    ok("the seller is alerted in the header and the New tab shows the count", (await sm.page.getByRole("link", { name: /Notifications, 1 unread/ }).count()) === 1 && /New\s*1/.test(t));
    await sm.page.screenshot({ path: `${SHOTS}/1-seller-orders-desktop.png` });
    t = await acted(sm.page, () => sm.page.getByRole("button", { name: "Accept order" }).first().click());
    ok("accepting from the list confirms and the order leaves the New tab", /Order accepted/.test(t) && /No new orders/.test(t));
    await sm.page.goto(`${BASE}/seller/orders?tab=todo`); await sm.page.getByRole("link", { name: "Open" }).first().click(); await sm.page.waitForURL(/\/seller\/orders\/[0-9a-f-]{36}$/);
    t = await text(sm.page);
    ok("the detail page unlocks the delivery address and phone once accepted", /14 Baner Road/.test(t) && /9876543210/.test(t) && /Marketplace commission/.test(t) && /Your payout/.test(t));
    await sm.page.screenshot({ path: `${SHOTS}/2-seller-order-detail-desktop.png`, fullPage: true });
    t = await acted(sm.page, () => sm.page.getByRole("button", { name: "Mark as packed" }).click());
    ok("packing moves the order to the 'Hand it to a courier' step", /Marked as packed/.test(t) && /Hand it to a courier/.test(t));
    await sm.page.fill("input[name=carrier]", "Delhivery"); await sm.page.fill("input[name=tracking]", "DLV-E2E-0001");
    t = await acted(sm.page, () => sm.page.getByRole("button", { name: "Mark as shipped" }).click());
    ok("shipping records the courier and tracking number and the page shows the tracking controls", /Marked as shipped/.test(t) && /DLV-E2E-0001/.test(t) && /On its way/.test(t));

    /* ---- the customer sees it: tracking, master status, notifications ---- */
    await cust.page.goto(`${BASE}/account/orders/${groupId}`); t = await text(cust.page);
    ok("the customer sees tracking for seller 1, and the master order is 'partially shipped' while seller 2 has not acted", /Delhivery/.test(t) && /DLV-E2E-0001/.test(t) && /partially shipped/i.test(t));
    await cust.page.goto(`${BASE}/account/notifications`); t = await text(cust.page);
    ok("the customer's alerts say the seller accepted and the order shipped", /The seller accepted your order/.test(t) && /Your order has shipped/.test(t));
    await cust.page.screenshot({ path: `${SHOTS}/3-customer-notifications-desktop.png` });
    await cust.page.getByRole("button", { name: "Mark all as read" }).click(); await cust.page.getByText("You are all caught up").waitFor({ timeout: 10000 });
    ok("marking alerts read clears the unread count", (await cust.page.getByRole("link", { name: /^Notifications$/ }).count()) === 1);

    /* ---- seller 2 (Omar) rejects: independent of seller 1, refund shown ---- */
    const so = await open(); await signIn(so.page, "omar@example.com");
    await so.page.goto(`${BASE}/seller/orders/${oOmar}`); t = await text(so.page);
    ok("seller 2 sees only their own part of the order", t.includes(other.title) && !t.includes(diya.title));
    await so.page.getByText("Reject this order").click(); await so.page.fill("input[name=reason]", "Out of stock at the warehouse");
    t = await acted(so.page, () => so.page.getByRole("button", { name: "Cancel this order" }).click());
    ok("rejecting needs a reason, then the order is cancelled and refunded", /Order cancelled/.test(t) && /refunded/i.test(t));
    await cust.page.goto(`${BASE}/account/orders/${groupId}`); t = await text(cust.page);
    ok("the customer sees seller 2's cancellation with the reason, and the master order follows seller 1 ('shipped')", /Out of stock at the warehouse/.test(t) && /Refund recorded/.test(t) && /\bshipped\b/i.test(t) && !/partially/i.test(t));

    /* ---- failed delivery, then delivered ---- */
    await sm.page.goto(`${BASE}/seller/orders/${oMaya}`);
    await sm.page.selectOption("select[name=status]", "out_for_delivery"); t = await acted(sm.page, () => sm.page.getByRole("button", { name: "Add update" }).click());
    ok("a tracking update is recorded", /Tracking updated/.test(t) && /Out for delivery/.test(t));
    await sm.page.selectOption("select[name=status]", "failed_attempt");
    t = await acted(sm.page, () => sm.page.getByRole("button", { name: "Add update" }).click());
    ok("a failed delivery without a reason is refused in plain words", /Please give a short reason/.test(t));
    await sm.page.selectOption("select[name=status]", "failed_attempt"); await sm.page.fill("input[name=note]", "Nobody home"); await sm.page.fill("input[name=location]", "Pune");
    t = await acted(sm.page, () => sm.page.getByRole("button", { name: "Add update" }).click());
    ok("a failed attempt is recorded; the parcel can now also be marked as returned", /Tracking updated/.test(t) && /Delivery failed|Delivery attempt failed/.test(t) && (await sm.page.getByRole("button", { name: /Parcel is back with me/ }).count()) === 1);
    await cust.page.goto(`${BASE}/account/orders/${groupId}`); t = await text(cust.page);
    ok("the customer is told the courier could not deliver", /could not deliver/i.test(t) && /nobody home/i.test(t));
    await sm.page.selectOption("select[name=status]", "out_for_delivery"); await acted(sm.page, () => sm.page.getByRole("button", { name: "Add update" }).click());
    t = await acted(sm.page, () => sm.page.getByRole("button", { name: "Mark as delivered" }).click());
    ok("the second attempt succeeds: delivered", /Marked as delivered/.test(t) && /Delivered/.test(t));
    await cust.page.goto(`${BASE}/account/orders/${groupId}`); t = await text(cust.page);
    ok("the customer's master order is now 'delivered'", /delivered/i.test(t));
    await cust.page.goto(`${BASE}/account/orders`); ok("the orders list shows the derived status", /delivered/i.test(await text(cust.page)));

    /* ---- a second order: failed delivery -> return to origin -> refund ---- */
    const cm = postgresCommerce(stack.pg.sql);
    const co = await cm.createCheckout({ buyerId: asha, customerName: "Asha Rao", phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045", lines: [{ productId: productIds.get(diya.id)!, qty: 1 }] });
    if ("error" in co) throw new Error(co.error);
    await cm.capturePayment(co.group.id, "pay_e2e_fulfilment_rto");
    const oRto = await orderOf(vMaya, co.group.id);
    await sm.page.goto(`${BASE}/seller/orders?tab=new`); t = await text(sm.page);
    ok("a newly paid order appears on the New tab without any reload tricks", t.includes(diya.title) && /New\s*1/.test(t));
    await sm.page.goto(`${BASE}/seller/orders/${oRto}`);
    await acted(sm.page, () => sm.page.getByRole("button", { name: "Accept order" }).click());
    await acted(sm.page, () => sm.page.getByRole("button", { name: "Mark as packed" }).click());
    await sm.page.fill("input[name=carrier]", "Blue Dart"); await sm.page.fill("input[name=tracking]", "BD-E2E-7001"); await acted(sm.page, () => sm.page.getByRole("button", { name: "Mark as shipped" }).click());
    ok("a return cannot be recorded before a failed delivery (the button is not offered)", (await sm.page.getByRole("button", { name: /Parcel is back with me/ }).count()) === 0);
    await sm.page.selectOption("select[name=status]", "failed_attempt"); await sm.page.fill("input[name=note]", "Address not found"); await acted(sm.page, () => sm.page.getByRole("button", { name: "Add update" }).click());
    await sm.page.selectOption("select[name=status]", "returning"); await acted(sm.page, () => sm.page.getByRole("button", { name: "Add update" }).click());
    t = await text(sm.page); ok("a returning parcel cannot be marked delivered (the button disappears)", (await sm.page.getByRole("button", { name: "Mark as delivered" }).count()) === 0 && /Returning to you/.test(t));
    t = await acted(sm.page, () => sm.page.getByRole("button", { name: /Parcel is back with me/ }).click());
    ok("the returned parcel refunds the customer and closes the order", /Return recorded/.test(t) && /refunded/i.test(t));
    await cust.page.goto(`${BASE}/account/orders/${co.group.id}`); t = await text(cust.page);
    ok("the customer sees the order as refunded", /refunded/i.test(t) && /Refund recorded/.test(t));
    await sm.page.goto(`${BASE}/seller/orders?tab=closed`); ok("the seller finds it under Cancelled & returned", (await text(sm.page)).includes(diya.title));

    /* ---- other people's orders ---- */
    await so.page.goto(`${BASE}/seller/orders/${oMaya}`); t = await text(so.page);
    ok("seller 2 cannot open seller 1's order (404)", /could not be found|not found/i.test(t) && !/DLV-E2E-0001/.test(t));
    await cust.page.goto(`${BASE}/seller/orders/${oMaya}`); t = await text(cust.page);
    ok("a customer cannot open a seller's order page: they are sent to shop onboarding and see no order data", /\/seller\/onboarding/.test(cust.page.url()) && !/Marketplace commission|DLV-E2E-0001/.test(t));
    const stranger = await open(); await signIn(stranger.page, "kiran@example.com");
    await stranger.page.goto(`${BASE}/account/orders/${groupId}`); ok("another customer cannot open this customer's order (404)", /could not be found|not found/i.test(await text(stranger.page)));
    await stranger.page.goto(`${BASE}/seller/orders`); t = await text(stranger.page);
    ok("a signed-in user with no shop sees an empty seller order list, never someone else's orders", !t.includes(diya.title) && !t.includes(other.title));
    const anon = await open(); await anon.page.goto(`${BASE}/seller/orders/${oMaya}`); ok("an anonymous visitor is sent to sign in", /\/login\?next=/.test(anon.page.url()));
    ok("the seller's list is the real one, not the demo store", !/Demo mode/.test(await (async () => { await sm.page.goto(`${BASE}/seller/orders`); return text(sm.page); })()));

    /* ---- phone layout ---- */
    const ph = await open({ width: 390, height: 844 }); await signIn(ph.page, "maya@example.com");
    await ph.page.goto(`${BASE}/seller/orders?tab=shipped`); await text(ph.page);
    ok("no horizontal scroll on the seller order list at phone width", (await ph.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
    await ph.page.screenshot({ path: `${SHOTS}/4-seller-orders-phone.png`, fullPage: true });
    await ph.page.goto(`${BASE}/seller/orders/${oMaya}`); await text(ph.page);
    ok("no horizontal scroll on the seller order detail at phone width", (await ph.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
    await ph.page.screenshot({ path: `${SHOTS}/5-seller-order-detail-phone.png`, fullPage: true });

    /* ---- the books ---- */
    ok("the ledger reconciles to zero after the whole journey", Number((await q<{ d: number }>("select difference as d from ledger_reconciliation"))[0].d) === 0);
    ok("no JavaScript or console errors in any page", errors.length === 0, errors.slice(0, 3).join(" | "));
  } finally {
    await browser.close(); app.kill(); await stack.stop();
  }
  const bad = results.filter((r) => !r[0]);
  console.log(`\n${results.length - bad.length}/${results.length} fulfilment journey checks passed`);
  process.exit(bad.length ? 1 : 0);
}
void main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
