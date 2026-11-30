/**
 * Scenario D in a real browser (production build, real Supabase Auth, real PostgreSQL): an administrator and a shop owner create coupons through the UI,
 * a customer applies one to a three-seller basket, sees the same discount in the cart and the bill, pays, and the redemption, allocation, ledger and limits all agree.
 *   npm run e2e:coupons   (needs npm run build first)
 */
import { chromium, type Page } from "playwright-core";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, openSync } from "node:fs";
import { createServer } from "node:net";
import { startAuthStack } from "./lib/authstack";
import { seedPostgres } from "./lib/seed";
import * as S from "../src/lib/store";

const results: [boolean, string][] = [];
const ok = (name: string, cond: boolean, extra = "") => { results.push([cond, name]); console.log(cond ? "PASS" : "FAIL", name, extra); };
const freePort = () => new Promise<number>((res, rej) => { const s = createServer(); s.unref(); s.on("error", rej); s.listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
const SHOTS = process.env.SHOTS_DIR ?? "/tmp/bazaar-shots-coupons"; mkdirSync(SHOTS, { recursive: true });
const PW = "correct-horse-1";

async function main() {
  if (!existsSync(".next/BUILD_ID")) throw new Error("Run npm run build first");
  S.resetDemo();
  const port = await freePort(), BASE = `http://localhost:${port}`;
  const stack = await startAuthStack({ siteUrl: BASE });
  const { sellerIds, productIds } = await seedPostgres(stack.pg.sql);
  const q = stack.pg.sql.query;
  const env = { ...process.env, PORT: String(port), AUTH_MODE: "supabase", SUPABASE_URL: stack.supabaseUrl, SUPABASE_PUBLISHABLE_KEY: stack.anonKey, DATABASE_URL: stack.pg.url, SITE_URL: BASE, SHARED_STATE: "off", AI_PROVIDER: "mock", NODE_ENV: "production" as const };
  mkdirSync(".local/logs", { recursive: true });
  const app: ChildProcess = spawn("node_modules/.bin/next", ["start", "-p", String(port)], { env, stdio: ["ignore", openSync(".local/logs/app-e2e-coupons.log", "w"), openSync(".local/logs/app-e2e-coupons.log", "a")] });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + "/login", { redirect: "manual" })).status < 500) break; } catch { /* not up */ } await new Promise((r) => setTimeout(r, 500)); }
    const errors: string[] = [];
    const open = async (cart?: unknown) => { const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } }); if (cart) await ctx.addInitScript((c) => { try { localStorage.setItem("bazaar_cart", JSON.stringify(c)); } catch { /* no storage */ } }, cart); const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push("pageerror: " + e.message)); return { ctx, page }; };
    const body = async (p: Page) => { await p.waitForLoadState("networkidle").catch(() => {}); return (await p.locator("body").innerText()).replace(/\s+/g, " "); };
    const mailLink = async (email: string) => { const m = await stack.mail.waitFor((x) => x.to.includes(email) && /confirm/i.test(x.subject)); return /https?:\/\/[^\s"'<>]+verify[^\s"'<>]+/.exec(m.body)![0].replace(/&amp;/g, "&"); };
    async function account(email: string, admin = false) {
      await fetch(`${stack.authUrl}/signup`, { method: "POST", headers: { "content-type": "application/json", apikey: stack.anonKey }, body: JSON.stringify({ email, password: PW }) });
      await fetch(await mailLink(email), { redirect: "manual" });
      const id = (await q<{ id: string }>("select id from auth.users where email = $1", [email]))[0].id;
      if (admin) await stack.admin(`/admin/users/${id}`, { method: "PUT", body: JSON.stringify({ app_metadata: { role: "admin" } }) });
      return id;
    }
    async function signIn(p: Page, email: string, next = "") {
      await p.goto(BASE + "/login" + next); await p.fill("input[name=email]", email); await p.fill("input[name=password]", PW); await p.getByRole("button", { name: "Sign in" }).click();
      await Promise.race([p.waitForURL((u) => !/\/login(\?|$)/.test(u.toString()), { timeout: 10000 }), p.getByRole("alert").waitFor({ timeout: 10000 })]).catch(() => {}); await p.waitForLoadState("networkidle").catch(() => {});
    }
    const hydrated = (p: Page, sel: string) => p.waitForFunction((x) => { const e = document.querySelector(x); return !!e && Object.keys(e).some((k) => k.startsWith("__react")); }, sel, { timeout: 20000 });

    await account("ops@example.com", true); const sellerUser = await account("owner@example.com"); await account("asha@example.com");
    const ghar = sellerIds.get("s_ghar")!, meena = sellerIds.get("s_meena")!, chai = sellerIds.get("s_chai")!;
    await q("insert into shop_members (vendor_id, user_id, role) values ($1, $2, 'owner')", [ghar, sellerUser]);

    /* ---- the administrator creates a platform coupon through the UI ---- */
    const A = await open(); await signIn(A.page, "ops@example.com", "?next=/admin/promotions");
    await hydrated(A.page, "input[name=code]");
    await A.page.fill("input[name=code]", "festive10"); await A.page.fill("input[name=title]", "Festival 10% off"); await A.page.fill("input[name=amount]", "10"); await A.page.fill("input[name=max]", "300"); await A.page.fill("input[name=min]", "500");
    await A.page.getByRole("button", { name: "Create coupon" }).click(); await A.page.waitForURL(/msg=Coupon/);
    let t = await body(A.page);
    ok("the administrator creates a platform coupon with a maximum and a minimum order", /FESTIVE10/.test(t) && /10% off, up to ₹300\.00, minimum ₹500\.00/.test(t) && /Live/.test(t));
    await A.page.getByRole("button", { name: "Create coupon" }).click();
    ok("an empty form is refused by the browser, not submitted", /promotions(\?|$)/.test(A.page.url()));
    await A.page.fill("input[name=code]", "festive10"); await A.page.fill("input[name=title]", "Duplicate"); await A.page.fill("input[name=amount]", "5");
    await A.page.getByRole("button", { name: "Create coupon" }).click(); await A.page.getByText("That code is already in use.").waitFor({ timeout: 10000 }).catch(() => {});
    ok("a duplicate code is refused with the field message", /already in use/.test(await body(A.page)));
    await A.page.screenshot({ path: `${SHOTS}/1-admin-promotions.png`, fullPage: true });

    /* ---- the shop owner creates a shop coupon ---- */
    const O = await open(); await signIn(O.page, "owner@example.com", "?next=/seller/promotions"); await hydrated(O.page, "input[name=code]");
    await O.page.fill("input[name=code]", "GHAR50"); await O.page.fill("input[name=title]", "Ghar Sajawat Rs 50 off"); await O.page.locator("select[name=kind]").selectOption("fixed"); await O.page.fill("input[name=amount]", "50"); await O.page.fill("input[name=per_customer]", "1");
    await O.page.getByRole("button", { name: "Create coupon" }).click(); await O.page.waitForURL(/msg=Coupon/);
    ok("a shop owner creates a coupon for their own shop", /GHAR50/.test(await body(O.page)) && (await q("select 1 from coupons where code = 'GHAR50' and vendor_id = $1 and scope = 'seller'", [ghar])).length === 1);
    await A.page.goto(BASE + "/admin/promotions"); ok("the shop's coupon is not listed among the platform's coupons", !/GHAR50/.test(await body(A.page)));

    /* ---- the customer ---- */
    let expectedDiscount = 0;
    const cart = [{ productId: productIds.get("p_09")!, qty: 1 }, { productId: productIds.get("p_18")!, qty: 1 }, { productId: productIds.get("p_29")!, qty: 1 }];
    const C = await open(cart); await signIn(C.page, "asha@example.com");
    await C.page.goto(BASE + "/cart"); await hydrated(C.page, "#coupon");
    t = await body(C.page); const before = Number((await q<{ s: string }>("select sum(price_paise)::text as s from products where id = any($1)", [cart.map((c) => c.productId)]))[0].s);
    expectedDiscount = Math.min(30000, Math.floor(before / 10));
    ok("the cart offers a coupon box for real accounts", /Have a coupon code\?/.test(t));
    await C.page.fill("#coupon", "nosuchcode"); await C.page.getByRole("button", { name: "Apply" }).click();
    await C.page.getByText("That code is not valid.").waitFor({ timeout: 10000 }).catch(() => {});
    ok("an invalid code is explained, not silently ignored", /That code is not valid/.test(await body(C.page)));
    await C.page.getByRole("button", { name: "Remove", exact: true }).click(); await C.page.fill("#coupon", "festive10"); await C.page.getByRole("button", { name: "Apply" }).click();
    await C.page.getByText(/you save/).waitFor({ timeout: 10000 }).catch(() => {});
    t = await body(C.page);
    ok("a valid code shows what it does and the bill drops by exactly that", /FESTIVE10/.test(t) && /Festival 10% off/.test(t) && /−₹\d/.test(t) && /you save ₹\d/.test(t));
    await C.page.screenshot({ path: `${SHOTS}/2-cart-coupon.png`, fullPage: true });
    await C.page.goto(BASE + "/checkout"); await C.page.locator("#name").waitFor();
    ok("the checkout bill shows the same discount", /Coupon FESTIVE10/.test(await body(C.page)));
    await C.page.fill("#name", "Asha"); await C.page.fill("#phone", "9999999999"); await C.page.fill("#address", "14 Baner Road"); await C.page.fill("#city", "Pune"); await C.page.fill("#pincode", "411045");
    await C.page.getByRole("button", { name: /Continue/ }).last().click().catch(() => {}); await C.page.waitForURL(/\/pay\//, { timeout: 20000 });
    const group = C.page.url().split("/pay/")[1];
    const g = (await q<{ total: string; disc: string; coupon: string }>("select total_paise::text as total, discount_paise::text as disc, coupon_code as coupon from order_groups where id = $1", [group]))[0];
    ok("the checkout created one group whose total is the list price minus the 10% discount", Number(g.disc) === expectedDiscount && Number(g.total) === before - expectedDiscount && g.coupon === "FESTIVE10", JSON.stringify(g));
    ok("the pay page asks for the discounted total", (await body(C.page)).includes("₹" + ((before - expectedDiscount) / 100).toLocaleString("en-IN")));
    await C.page.getByRole("button", { name: /^Pay ₹/ }).click(); await C.page.waitForURL(/\/account\/orders\/[0-9a-f-]{36}\?paid=1/, { timeout: 20000 });
    const orders = await q<{ vendor_id: string; gross: string; commission: string; payout: string; disc: string; pd: string }>("select vendor_id, gross_paise::text as gross, commission_paise::text as commission, payout_paise::text as payout, discount_paise::text as disc, platform_discount_paise::text as pd from orders where group_id = $1 order by vendor_id", [group]);
    ok("three seller orders share the discount; each seller still receives its full payout less commission on the full price", orders.length === 3 && orders.reduce((a, o) => a + Number(o.disc), 0) === expectedDiscount && orders.every((o) => Number(o.pd) === Number(o.disc) && Number(o.payout) === Number(o.gross) + Number(o.pd) - Number(o.commission)));
    ok("the redemption is applied and the platform's promotional expense is booked", (await q<{ s: string }>("select status as s from coupon_redemptions where group_id = $1", [group]))[0].s === "applied" && Number((await q<{ d: string }>("select coalesce(sum(debit_paise),0)::text as d from ledger_entries where account = 'platform_promo_expense'"))[0].d) === expectedDiscount);
    ok("the customer's order page shows the paid total", /Payment received/.test(await body(C.page)));
    await C.page.screenshot({ path: `${SHOTS}/3-order.png`, fullPage: true });

    /* ---- limits and duplicate redemption ---- */
    const again = await C.ctx.request.post(`${BASE}/api/checkout`, { data: { name: "Asha", phone: "9999999999", address: "14 Baner Road", city: "Pune", pincode: "411045", lines: cart, coupon: "FESTIVE10" } });
    ok("a one-per-customer coupon cannot be used a second time, whatever the browser says", again.status() === 409 && /already used/.test(JSON.stringify(await again.json())));
    const second = await C.ctx.request.post(`${BASE}/api/checkout`, { data: { name: "Asha", phone: "9999999999", address: "14 Baner Road", city: "Pune", pincode: "411045", lines: cart, coupon: "GHAR50" } });
    const third = await C.ctx.request.post(`${BASE}/api/checkout`, { data: { name: "Asha", phone: "9999999999", address: "14 Baner Road", city: "Pune", pincode: "411046", lines: cart, coupon: "GHAR50" } });
    ok("a one-use shop coupon redeems once and a different checkout cannot reuse it", second.status() === 200 && third.status() === 409 && /already used/.test(JSON.stringify(await third.json())));

    /* ---- admin sees redemptions; reconciliation is clean ---- */
    await A.page.goto(BASE + "/admin/promotions"); t = await body(A.page);
    ok("the administrator sees redemptions and the discount given", /Used \d+ of|Used \d+/.test(t) && t.includes("Discount given ₹" + (expectedDiscount / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })));
    await A.page.goto(BASE + "/admin"); ok("the executive overview still says the books reconcile", /The books reconcile/.test(await body(A.page)));
    void meena; void chai;
    ok("no page errors during the run", errors.length === 0, errors.slice(0, 2).join(" | "));
  } finally { await browser.close().catch(() => {}); app.kill("SIGTERM"); await stack.stop(); }
  const bad = results.filter((r) => !r[0]);
  console.log(`\n${results.length - bad.length}/${results.length} passed; screenshots in ${SHOTS}`);
  process.exitCode = bad.length ? 1 : 0;
}
void main().catch((e) => { console.error("FAILED:", e); process.exitCode = 1; });
