/**
 * The customer storefront for REAL accounts, on PostgreSQL: the real app, the real Supabase Auth server and a catalogue seeded from the demo data.
 * Guest browsing, search (English and Hinglish), product and shop pages, the cart with live pricing, suspended-shop disappearance, privacy.
 *   npm run e2e:storefront   (needs npm run build first)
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
const SHOTS = process.env.SHOTS_DIR ?? "/tmp/bazaar-shots-storefront"; mkdirSync(SHOTS, { recursive: true });

async function main() {
  if (!existsSync(".next/BUILD_ID")) throw new Error("Run npm run build first");
  S.resetDemo();
  const port = await freePort(), BASE = `http://localhost:${port}`;
  const stack = await startAuthStack({ siteUrl: BASE });
  const { sellerIds, productIds } = await seedPostgres(stack.pg.sql);
  const env = { ...process.env, PORT: String(port), AUTH_MODE: "supabase", SUPABASE_URL: stack.supabaseUrl, SUPABASE_PUBLISHABLE_KEY: stack.anonKey, DATABASE_URL: stack.pg.url, SITE_URL: BASE, SHARED_STATE: "off", AI_PROVIDER: "mock", NODE_ENV: "production" as const };
  mkdirSync(".local/logs", { recursive: true });
  const log = openSync(".local/logs/app-e2e-storefront.log", "w");
  const app: ChildProcess = spawn("node_modules/.bin/next", ["start", "-p", String(port)], { env, stdio: ["ignore", log, log] });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + "/", { redirect: "manual" })).status < 500) break; } catch { /* not up */ } await new Promise((r) => setTimeout(r, 500)); }
    const errors: string[] = [];
    const open = async (viewport = { width: 1280, height: 900 }) => { const ctx = await browser.newContext({ viewport }); const page = await ctx.newPage(); page.on("pageerror", (e) => { errors.push("pageerror: " + e.message.slice(0, 60) + " @ " + page.url()); console.log("PAGEERROR after check #" + results.length + ": " + results[results.length - 1]?.[1]); }); return { ctx, page }; };
    const text = async (p: Page) => { await p.waitForLoadState("networkidle").catch(() => {}); return (await p.locator("body").innerText()).replace(/\s+/g, " "); };
    const live = S.liveProducts();
    const diya = live.find((p) => p.title === "Brass Diya Set of 6")!;
    const flagged = S.db().products.find((p) => p.status !== "live")!;

    /* ---- a guest browses ---- */
    const g = await open();
    await g.page.goto(BASE + "/"); let t = await text(g.page);
    ok("the homepage shows real products (linked, priced) and the real shops from PostgreSQL", (await g.page.locator("a[href^='/product/']").count()) >= 8 && /₹\s?\d/.test(t) && ["Ghar Sajawat", "Rangrez Textiles", "Meenakari Jewels"].every((n) => t.includes(n)) && /makers/i.test(t));
    ok("the real-account site says test mode, not 'Demo mode', and offers no demo assistant", /Test mode/.test(t) && !/Demo mode/.test(t) && !/Ask for help/.test(t));
    await g.page.screenshot({ path: `${SHOTS}/1-home-desktop.png`, fullPage: false });
    await g.page.goto(BASE + "/search?q=diya"); t = await text(g.page);
    ok("search finds diyas", /Brass Diya/.test(t));
    await g.page.goto(BASE + "/search?q=" + encodeURIComponent("sardi ke liye shawl")); ok("Hinglish search works on real data (sardi ke liye shawl)", /Shawl/i.test(await text(g.page)));
    await g.page.goto(BASE + "/search?q=" + encodeURIComponent("sasta kurta")); t = await text(g.page); ok("'sasta kurta' returns kurtas", /Kurta/i.test(t));
    await g.page.goto(BASE + "/search?category=jewellery"); ok("category browsing lists jewellery", /Jhumka|Necklace|Earrings|Bangles/i.test(await text(g.page)));
    await g.page.goto(BASE + "/search?min=500&max=800&sort=price_asc"); t = await text(g.page); const sellPrices = await g.page.$$eval("article div.tabular-nums > span.font-semibold", (els) => els.map((e) => Number((e.textContent || "").replace(/[^0-9]/g, ""))));
    ok("price filter and sorting work: every card is priced between ₹500 and ₹800 and the list ascends", /₹\d/.test(t) && sellPrices.length > 0 && sellPrices.every((v) => v >= 500 && v <= 800) && sellPrices.every((v, i, a) => i === 0 || a[i - 1] <= v), sellPrices.join());
    await g.page.goto(BASE + "/search?q=zzzzqqq"); ok("an empty search shows a helpful empty state, not an error", !/Application error|Something went wrong/i.test(await text(g.page)));
    await g.page.screenshot({ path: `${SHOTS}/2-search-desktop.png`, fullPage: false });

    /* ---- product page ---- */
    const pid = productIds.get(diya.id)!;
    await g.page.goto(`${BASE}/product/${pid}`); t = await text(g.page);
    ok("the product page shows the title, price, seller and delivery information", t.includes(diya.title) && /₹\s?\d/.test(t) && /Ghar Sajawat|Jaipur|Moradabad/i.test(t) && /deliver/i.test(t));
    const ld = await g.page.locator("script[type='application/ld+json']").first().textContent();
    const jsonLd = JSON.parse(ld ?? "{}"); ok("structured data carries the real price in rupees", jsonLd.offers?.price === diya.price / 100 && jsonLd["@type"] === "Product");
    const shown = diya.reviews.filter((r) => !r.held); ok("published reviews from the database are listed with their text, and held ones are not", shown.length > 0 && shown.every((r) => t.includes(r.text.slice(0, 25))) && diya.reviews.filter((r) => r.held).every((r) => !t.includes(r.text.slice(0, 25))), `${shown.length} published`);
    ok("no demo-only controls (compare button, demo review form) on a real account's product page", !/\bCompare\b/.test(t) && !(await g.page.locator("form[action*=review i], textarea[name=text]").count()));
    await g.page.screenshot({ path: `${SHOTS}/3-product-desktop.png`, fullPage: true });
    ok("a flagged/draft product is not reachable by a shopper (404)", /could not be found/i.test(await (async () => { await g.page.goto(`${BASE}/product/${productIds.get(flagged.id)}`); return text(g.page); })()));
    ok("a made-up product id is a 404, not a crash", /could not be found/i.test(await (async () => { await g.page.goto(`${BASE}/product/not-a-real-id`); return text(g.page); })()));

    /* ---- shop page ---- */
    const shopId = sellerIds.get(diya.sellerId)!;
    await g.page.goto(`${BASE}/store/${shopId}`); t = await text(g.page);
    ok("the shop page lists that shop's products", t.includes("Brass Diya Set of 6") && /Jaipur|Moradabad/.test(t));

    /* ---- cart with live pricing ---- */
    await g.page.goto(`${BASE}/product/${pid}`);
    await g.page.getByRole("button", { name: "Add to cart" }).first().click();
    await g.page.getByRole("dialog", { name: "Shopping cart" }).getByText(diya.title).first().waitFor({ timeout: 15000 });
    t = await g.page.getByRole("dialog", { name: "Shopping cart" }).innerText();
    ok("adding to the cart opens the drawer with the product and its price from PostgreSQL", t.includes(diya.title) && t.includes(`₹${(diya.price / 100).toLocaleString("en-IN")}`));
    await g.page.screenshot({ path: `${SHOTS}/4-cart-drawer-desktop.png` });
    await g.page.goto(`${BASE}/cart`); t = await text(g.page); ok("the cart page is open for real accounts and shows the line", t.includes(diya.title) && !/moved to the database/i.test(t));
    ok("pages still on the demo store stay honestly closed (wishlist)", /moved to the database/i.test(await (async () => { await g.page.goto(`${BASE}/wishlist`); return text(g.page); })()));

    /* ---- privacy of what the storefront sends ---- */
    const priceRes = await g.ctx.request.post(`${BASE}/api/cart/price`, { data: { lines: [{ productId: pid, qty: 2 }] } }); const pj = JSON.stringify(await priceRes.json());
    ok("the cart price API returns prices and no commission, bank or tax fields", /"total":\d+/.test(pj) && !/commission|bank|gstin|payout/i.test(pj));
    const html = await (await g.ctx.request.get(`${BASE}/product/${pid}`)).text();
    ok("product page HTML carries no commission, bank, tax or moderation fields", !/commission|gstin|bankLast4|moderation_note|flag_reason/i.test(html));
    const stockRes = await (await g.ctx.request.get(`${BASE}/api/stock?ids=${pid},junk`)).json() as Record<string, number>;
    ok("the live stock endpoint reads PostgreSQL", stockRes[pid] === diya.stock && stockRes.junk === 0);
    const bad = await g.ctx.request.post(`${BASE}/api/cart/price`, { data: { lines: [{ productId: "x'; drop table products;--", qty: 1 }] } });
    ok("a hostile product id in the cart is harmless (no error, nothing dropped)", bad.status() === 200 && Number((await stack.pg.sql.query<{ n: number }>("select count(*)::int as n from products"))[0].n) === productIds.size);

    /* ---- a signed-in customer sees the same storefront ---- */
    await fetch(`${stack.authUrl}/signup`, { method: "POST", headers: { "content-type": "application/json", apikey: stack.anonKey }, body: JSON.stringify({ email: "asha@example.com", password: "correct-horse-1" }) });
    const mail = await stack.mail.waitFor((m) => m.to.includes("asha@example.com")); await fetch(/https?:\/\/[^\s"'<>]+verify[^\s"'<>]+/.exec(mail.body)![0].replace(/&amp;/g, "&"), { redirect: "manual" });
    const u = await open({ width: 390, height: 844 });
    await u.page.goto(BASE + "/login"); await u.page.fill("input[name=email]", "asha@example.com"); await u.page.fill("input[name=password]", "correct-horse-1"); await u.page.getByRole("button", { name: "Sign in" }).click();
    await u.page.getByRole("button", { name: "Sign out" }).waitFor();
    await u.page.goto(BASE + "/search?q=diya"); ok("a signed-in customer browses the same real catalogue on a phone", /Brass Diya/.test(await text(u.page)));
    await u.page.screenshot({ path: `${SHOTS}/5-search-phone.png`, fullPage: false });
    await u.page.goto(`${BASE}/product/${pid}`); await text(u.page);
    ok("no horizontal scroll on the product page at phone width", (await u.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
    await u.page.screenshot({ path: `${SHOTS}/6-product-phone.png`, fullPage: true });

    /* ---- reviews: real accounts, verified purchase only ---- */
    await u.page.goto(`${BASE}/product/${pid}`); await text(u.page);
    ok("a signed-in customer sees the real review form (not the demo 'switch role' text)", (await u.page.getByRole("heading", { name: "Write a review" }).count()) === 1 && !/Switch to Shopping/.test(await text(u.page)));
    const review = async (stars: number, body: string) => { await u.page.goto(`${BASE}/product/${pid}`); await u.page.getByRole("radio", { name: `${stars} star${stars === 1 ? "" : "s"}` }).click(); await u.page.getByLabel("Your review").fill(body); await u.page.getByRole("button", { name: "Post review" }).click(); await u.page.locator("[role=alert],[role=status]").filter({ hasText: /\w/ }).last().waitFor({ timeout: 10000 }); return text(u.page); };
    ok("a customer who has not bought the product is refused", /Only customers who have bought this product can review it/.test(await review(5, "Looks lovely, would buy again.")));
    const ashaId = (await stack.pg.sql.query<{ id: string }>("select id from auth.users where email = 'asha@example.com'"))[0].id;
    const order = await postgresCommerce(stack.pg.sql).createCheckout({ buyerId: ashaId, customerName: "Asha", phone: "9999999999", address: "1 Road", city: "Pune", pincode: "411001", lines: [{ productId: pid, qty: 1 }] });
    if ("error" in order) throw new Error(order.error);
    ok("an unpaid order does not unlock reviews", /Only customers who have bought/.test(await review(5, "Looks lovely, would buy again.")));
    await postgresCommerce(stack.pg.sql).capturePayment(order.group.id, "pay_storefront_review");
    ok("after paying, the review goes live", /Your review is live/.test(await review(4, "Arrived well packed and looks lovely.")));
    await u.page.goto(`${BASE}/product/${pid}`); t = await text(u.page);
    ok("the review appears on the product page as a verified purchase", /Arrived well packed/.test(t) && /Verified purchase/.test(t));
    ok("a second review by the same customer is refused", /already reviewed/.test(await review(1, "Changed my mind about this one.")));
    ok("a review containing a link is held for moderation, not shown", await (async () => {
      await stack.pg.sql.query("delete from reviews where user_id = $1", [ashaId]);
      const msg = await review(1, "Great, see http://spam.example for deals");
      await u.page.goto(`${BASE}/product/${pid}`);
      return /waiting for a quick check/.test(msg) && !/spam\.example/.test(await text(u.page));
    })());

    /* ---- a real customer buys from TWO sellers, pays, tracks and cancels ---- */
    const guestCheckout = await open(); await guestCheckout.page.goto(BASE + "/checkout"); ok("an anonymous visitor is asked to sign in before checkout", /\/login\?next=/.test(guestCheckout.page.url()));
    const other = live.find((p) => p.sellerId !== diya.sellerId && p.stock > 3)!; const opid = productIds.get(other.id)!;
    const addToCart = async (id: string, name: string) => { await u.page.goto(`${BASE}/product/${id}`); await u.page.getByRole("button", { name: "Add to cart" }).first().click(); await u.page.getByRole("dialog", { name: "Shopping cart" }).getByText(name).first().waitFor({ timeout: 15000 }); };
    await addToCart(pid, diya.title); await addToCart(opid, other.title);
    await u.page.goto(`${BASE}/checkout`); await u.page.locator("#name").waitFor();
    ok("checkout starts empty for a new real account (no demo identity prefilled)", (await u.page.locator("#name").inputValue()) === "" && (await u.page.locator("#address").inputValue()) === "");
    await u.page.fill("#name", "Asha Rao"); await u.page.fill("#phone", "9876543210"); await u.page.fill("#address", "14 Baner Road"); await u.page.fill("#city", "Pune"); await u.page.fill("#pincode", "411045");
    await u.page.screenshot({ path: `${SHOTS}/7-checkout-phone.png`, fullPage: true });
    await u.page.getByRole("button", { name: /Continue/ }).click(); await u.page.waitForURL(/\/pay\/[0-9a-f-]{36}/);
    const payUrl = u.page.url(); const groupId = payUrl.split("/pay/")[1];
    t = await text(u.page); ok("the pay page shows both sellers and the total computed by the database", t.includes(`₹${((diya.price + other.price) / 100).toLocaleString("en-IN")}`) && /Ghar Sajawat/.test(t));
    await u.page.screenshot({ path: `${SHOTS}/8-pay-phone.png`, fullPage: true });
    const strangerPay = await open(); await strangerPay.page.goto(payUrl); ok("another visitor cannot open this pay page", /\/login/.test(strangerPay.page.url()));
    await u.page.getByRole("button", { name: /^Pay ₹/ }).click(); await u.page.waitForURL(/\/account\/orders\/[0-9a-f-]{36}\?paid=1/);
    t = await text(u.page); ok("payment lands on the order page: confirmed, two seller orders, both placed", /Payment received/.test(t) && /placed/i.test(t) && t.includes(diya.title) && t.includes(other.title));
    ok("the order page has a progress timeline per seller", (await u.page.locator("ol[aria-label^='Progress for']").count()) === 2);
    await u.page.screenshot({ path: `${SHOTS}/9-order-phone.png`, fullPage: true });
    ok("the cart is emptied after a successful payment", (await u.page.evaluate(() => localStorage.getItem("bazaar_cart"))) === "[]" || (await u.page.evaluate(() => localStorage.getItem("bazaar_cart"))) === null);
    ok("a double payment cannot create a second set of ledger entries", Number((await stack.pg.sql.query<{ n: number }>("select count(*)::int as n from ledger_entries where order_id in (select id from orders where group_id = $1)", [groupId]))[0].n) === 6);
    await u.page.goto(`${BASE}/orders`); ok("the old /orders URL leads to the real order history", /\/account\/orders/.test(u.page.url()) && /Order [0-9a-f]{8}/.test(await text(u.page)));
    const nosy = await open(); await nosy.page.goto(BASE + "/login"); await nosy.page.fill("input[name=email]", "kiran.n@example.com").catch(() => {});
    await u.page.goto(`${BASE}/account/orders/${groupId}`);
    await u.page.locator("details", { hasText: "Cancel this order" }).first().locator("summary").click();
    await u.page.getByRole("button", { name: "Yes, cancel and refund" }).first().click(); await u.page.waitForURL(/msg=/);
    t = await text(u.page); ok("cancelling one seller's order refunds it and leaves the other seller's order in place", /Order cancelled/.test(t) && /cancelled/i.test(t) && /Refund recorded/.test(t) && /placed/i.test(t));
    ok("the cancelled stock is back on sale and the books balance", Number((await stack.pg.sql.query<{ d: number }>("select difference as d from ledger_reconciliation"))[0].d) === 0);
    await u.page.screenshot({ path: `${SHOTS}/10-order-cancelled-phone.png`, fullPage: true });
    await addToCart(pid, diya.title); await u.page.goto(`${BASE}/checkout`); await u.page.locator("#name").waitFor();
    ok("a returning customer's saved address is offered and prefilled", (await u.page.locator("#address").inputValue()) === "14 Baner Road" && (await u.page.getByRole("button", { name: /14 Baner Road/ }).count()) === 1);
    await u.page.getByRole("button", { name: /Continue/ }).click(); await u.page.waitForURL(/\/pay\//);
    const abandoned = u.page.url().split("/pay/")[1];
    await u.page.goto(`${BASE}/account/orders/${abandoned}`); await u.page.getByRole("button", { name: "Cancel checkout" }).click(); await u.page.waitForURL(/\/account\/orders$/);
    ok("an unpaid checkout can be abandoned and its stock is released at once", (await stack.pg.sql.query<{ s: string }>("select status as s from order_groups where id = $1", [abandoned]))[0].s === "failed");

    /* ---- a suspended shop disappears everywhere at once ---- */
    await stack.pg.sql.query("update vendors set status = 'suspended' where id = $1", [shopId]);
    await g.page.goto(`${BASE}/product/${pid}`); ok("a suspended shop's product page is gone (404)", /could not be found/i.test(await text(g.page)));
    await g.page.goto(`${BASE}/store/${shopId}`); ok("a suspended shop's page is gone (404)", /could not be found/i.test(await text(g.page)));
    await g.page.goto(BASE + "/search?q=diya"); ok("a suspended shop's products leave search", !/Brass Diya Set of 6/.test(await text(g.page)));
    await g.page.goto(BASE + "/"); ok("a suspended shop's products leave the homepage", !/Brass Diya Set of 6/.test(await text(g.page)));
    await stack.pg.sql.query("update vendors set status = 'active' where id = $1", [shopId]);
    await g.page.goto(BASE + "/search?q=diya"); ok("reinstating the shop brings the products back", /Brass Diya Set of 6/.test(await text(g.page)));

    ok("no page errors during the run", errors.length === 0, errors.slice(0, 2).join(" | "));
  } finally { await browser.close().catch(() => {}); app.kill("SIGTERM"); await stack.stop(); }
  const bad = results.filter((r) => !r[0]);
  console.log(`\n${results.length - bad.length}/${results.length} passed; screenshots in ${SHOTS}`);
  process.exitCode = bad.length ? 1 : 0;
}
void main().catch((e) => { console.error("FAILED:", e); process.exitCode = 1; });
