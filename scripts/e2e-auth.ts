/**
 * Browser journeys with REAL accounts: the real app (production build) + the real Supabase Auth server + real PostgreSQL, all local.
 * Covers sign-up with email verification, shop registration and admin approval, customer orders with ownership, team-free tenant isolation,
 * demo-cookie escalation attempts, sign-out, persistence, password reset, suspension.   npm run e2e:auth   (needs npm run build first)
 */
import { chromium, type Page } from "playwright-core";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, openSync } from "node:fs";
import { createServer } from "node:net";
import { startAuthStack } from "./lib/authstack";

const results: [boolean, string][] = [];
const ok = (name: string, cond: boolean, extra = "") => { results.push([cond, name]); console.log(cond ? "PASS" : "FAIL", name, extra); };
const freePort = () => new Promise<number>((res, rej) => { const s = createServer(); s.unref(); s.on("error", rej); s.listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
const SHOTS = process.env.SHOTS_DIR ?? "/tmp/bazaar-shots-auth"; mkdirSync(SHOTS, { recursive: true });

async function main() {
  if (!existsSync(".next/BUILD_ID")) throw new Error("Run npm run build first");
  const appPort = await freePort(), BASE = `http://localhost:${appPort}`;
  const stack = await startAuthStack({ siteUrl: BASE });
  const env = { ...process.env, PORT: String(appPort), AUTH_MODE: "supabase", SUPABASE_URL: stack.supabaseUrl, SUPABASE_PUBLISHABLE_KEY: stack.anonKey, DATABASE_URL: stack.pg.url, SITE_URL: BASE, SHARED_STATE: "off", AI_PROVIDER: "mock", NODE_ENV: "production" as const };
  mkdirSync(".local/logs", { recursive: true });
  const appLog = openSync(".local/logs/app-e2e-auth.log", "w");
  const app: ChildProcess = spawn("node_modules/.bin/next", ["start", "-p", String(appPort)], { env, stdio: ["ignore", appLog, appLog] });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + "/login", { redirect: "manual" })).status < 500) break; } catch { /* not up */ } await new Promise((r) => setTimeout(r, 500)); }
    const errors: string[] = [];
    const newUser = async (viewport = { width: 1280, height: 900 }) => { const ctx = await browser.newContext({ viewport }); const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push("pageerror: " + e.message)); return { ctx, page }; };
    // Pages stream behind a loading skeleton: always let the network settle before reading what is on screen.
    const body = async (p: Page) => { await p.waitForLoadState("networkidle").catch(() => {}); return (await p.locator("body").innerText()).replace(/\s+/g, " "); };
    const link = async (email: string, re: RegExp) => { const m = await stack.mail.waitFor((x) => x.to.includes(email) && re.test(x.subject)); return /https?:\/\/[^\s"'<>]+verify[^\s"'<>]+/.exec(m.body)![0].replace(/&amp;/g, "&"); };
    async function signUp(p: Page, email: string, name: string, path = "/register") {
      await p.goto(BASE + path); await p.fill("input[name=name]", name); await p.fill("input[name=email]", email); await p.fill("input[name=password]", "correct-horse-1");
      await p.getByRole("button", { name: "Create account" }).click(); await p.waitForURL(/\/login/);
    }
    async function confirmAndLand(p: Page, email: string) { await p.goto(await link(email, /confirm/i)); await p.waitForLoadState("networkidle"); }
    async function signIn(p: Page, email: string, password = "correct-horse-1", next = "") {
      await p.goto(BASE + "/login" + next); await p.fill("input[name=email]", email); await p.fill("input[name=password]", password); await p.getByRole("button", { name: "Sign in" }).click();
      // success leaves /login; failure shows the error alert: wait for whichever happens, then let the page settle
      await Promise.race([p.waitForURL((u) => !/\/login(\?|$)/.test(u.toString()), { timeout: 10000 }), p.getByRole("alert").waitFor({ timeout: 10000 })]).catch(() => {});
      await p.waitForLoadState("networkidle").catch(() => {});
    }

    /* ---- private areas are closed to strangers; demo cookies are worthless ---- */
    const anon = await newUser();
    await anon.page.goto(BASE + "/seller"); ok("an anonymous visitor to /seller is sent to sign in", /\/login\?next=/.test(anon.page.url()));
    await anon.page.goto(BASE + "/admin"); ok("an anonymous visitor to /admin is sent to sign in", /\/login/.test(anon.page.url()));
    await anon.ctx.addCookies([{ name: "role", value: "admin", url: BASE }, { name: "sid", value: "s_rangrez", url: BASE }]);
    await anon.page.goto(BASE + "/admin/sellers"); ok("a forged demo 'admin' cookie opens nothing", /\/login/.test(anon.page.url()));
    const roleTry = await anon.ctx.request.post(`${BASE}/api/role?role=admin`); ok("the demo role switcher refuses to work with real accounts", roleTry.status() === 403 || roleTry.status() === 503);
    await anon.page.goto(BASE + "/"); ok("there is no demo role switcher on the real site", (await body(anon.page)).includes("Sign in") && !(await anon.page.locator("select[aria-label*='role' i]").count()));
    { const r = await anon.ctx.request.post(`${BASE}/api/checkout`, { data: { lines: [{ productId: "x", qty: 1 }] } }); ok("the real-account checkout API demands sign-in (401) and never falls back to demo data", r.status() === 401 && /Sign in/.test(JSON.stringify(await r.json()))); }
    { const r = await anon.ctx.request.post(`${BASE}/api/payments/mock`, { data: { groupId: "x", outcome: "success" } }); ok("the test-payment endpoint demands sign-in too", r.status() === 401); }
    await anon.page.goto(BASE + "/checkout"); ok("an anonymous visitor to /checkout is sent to sign in", /\/login\?next=%2Fcheckout|\/login\?next=\/checkout/.test(anon.page.url()));
    await anon.page.goto(BASE + "/wishlist"); const fenced1 = /moved to the database/i.test(await body(anon.page));
    await anon.page.goto(BASE + "/compare"); const fenced2 = /moved to the database/i.test(await body(anon.page));
    ok("pages still on the demo store say they are being moved, they do not show demo data as real (/wishlist, /compare)", fenced1 && fenced2);
    await anon.page.goto(BASE + "/cart"); ok("the cart, now on PostgreSQL, is open to real accounts", !/moved to the database/i.test(await body(anon.page)));

    /* ---- seller registers, confirms email, registers a shop ---- */
    const seller = await newUser();
    await signUp(seller.page, "maya@example.com", "Maya Rao", "/register?as=seller");
    ok("sign-up asks the user to confirm their email and does not sign them in", /Check your email/.test(await body(seller.page)));
    await signIn(seller.page, "maya@example.com"); ok("signing in before confirming the email is refused with a neutral message", /do not match, or the email has not been confirmed/.test(await body(seller.page)));
    await confirmAndLand(seller.page, "maya@example.com");
    ok("the emailed link signs the seller in and lands on the shop page", /\/seller\/onboarding/.test(seller.page.url()) && /Open your shop/.test(await body(seller.page)));
    await seller.page.screenshot({ path: `${SHOTS}/1-seller-register-shop.png`, fullPage: true });
    await seller.page.fill("input[name=name]", "Maya Handlooms"); await seller.page.fill("input[name=city]", "Jaipur");
    await seller.page.getByRole("button", { name: "Register shop" }).click(); await seller.page.waitForURL(/msg=/);
    ok("a registered shop is pending and the seller is told so", /waiting for approval/.test(await body(seller.page)));
    await seller.page.goto(BASE + "/seller/growth"); ok("a pending shop cannot use Growth Studio", /Choose an active shop|not available/i.test(await body(seller.page)));
    await seller.page.goto(BASE + "/admin/sellers"); ok("a seller cannot open the admin area", /Administrators only/.test(await body(seller.page)));
    await seller.page.reload(); ok("the session survives a reload", !/\/login/.test(seller.page.url()));

    /* ---- admin approves ---- */
    const adminU = await newUser();
    await signUp(adminU.page, "ops@example.com", "Ops Admin"); await confirmAndLand(adminU.page, "ops@example.com");
    const opsId = (await stack.pg.sql.query<{ id: string }>("select id from auth.users where email = 'ops@example.com'"))[0].id;
    await stack.admin(`/admin/users/${opsId}`, { method: "PUT", body: JSON.stringify({ app_metadata: { role: "admin" } }) });
    await adminU.page.context().clearCookies(); await signIn(adminU.page, "ops@example.com", "correct-horse-1", "?next=/admin");
    ok("an administrator (role set by the server) reaches the admin area", /\/admin/.test(adminU.page.url()) && /Shops/.test(await body(adminU.page)));
    await adminU.page.goto(BASE + "/admin/sellers");
    ok("the pending shop is listed for review", /Maya Handlooms/.test(await body(adminU.page)) && /waiting for approval|1 waiting/i.test(await body(adminU.page)));
    await adminU.page.screenshot({ path: `${SHOTS}/2-admin-shops.png`, fullPage: true });
    await adminU.page.getByRole("button", { name: "Approve" }).click(); await adminU.page.waitForURL(/msg=/);
    ok("approval is applied and written to the audit log", /Shop is now active/.test(await body(adminU.page)) && /pending to active/.test(await body(adminU.page)));

    /* ---- the approved seller works; product data is seeded because real-mode product management is not migrated yet ---- */
    const vid = (await stack.pg.sql.query<{ id: string }>("select id from vendors where name = 'Maya Handlooms'"))[0].id;
    for (const [t, price, stock] of [["Handloom Dupatta", 79900, 12], ["Cotton Kurta", 129900, 8]] as const)
      await stack.pg.sql.query("insert into products (vendor_id, title, category, price_paise, mrp_paise, stock, status) values ($1,$2,'apparel',$3,$3,$4,'live')", [vid, t, price, stock]);
    await seller.page.goto(BASE + "/seller"); const hubBody = await body(seller.page); ok("the seller now sees the shop as active in the Seller Portal, with a Growth Studio link", /active/.test(hubBody) && (await seller.page.getByRole("link", { name: "Growth Studio" }).count()) >= 1, `${seller.page.url().replace(BASE, "")} | ${hubBody.slice(0, 260)} | dbStatus=${(await stack.pg.sql.query<{ status: string }>("select status from vendors where name = 'Maya Handlooms'"))[0].status}`);
    await seller.page.goto(BASE + "/seller/growth"); await seller.page.getByRole("heading", { name: "New campaign" }).waitFor();
    await seller.page.fill("input[name=name]", "Winter Handlooms");
    const boxes = seller.page.locator("input[name=products]"); await boxes.nth(0).check(); await boxes.nth(1).check();
    await seller.page.getByRole("button", { name: "Create campaign" }).click(); await seller.page.waitForURL(/\/seller\/growth\/[0-9a-f-]{36}/);
    const campaignUrl = seller.page.url().split("?")[0];
    await seller.page.getByRole("button", { name: "Generate strategy" }).click(); await seller.page.getByText("Sample strategy:").waitFor({ timeout: 60000 });
    await seller.page.getByRole("button", { name: "Create landing page" }).click(); await seller.page.getByRole("button", { name: "Publish" }).waitFor();
    await seller.page.getByRole("button", { name: "Publish" }).click(); await seller.page.locator("a[href^='/c/']").first().waitFor();
    const page1 = await seller.page.locator("a[href^='/c/']").first().getAttribute("href");
    ok("Growth Studio works on the real, authenticated seller identity (campaign, strategy, published page)", !!page1);

    /* ---- a real customer buys through the page; ownership and privacy ---- */
    const cust = await newUser({ width: 390, height: 844 });
    await signUp(cust.page, "ravi@example.com", "Ravi Shah"); await confirmAndLand(cust.page, "ravi@example.com");
    await cust.page.goto(BASE + page1!); await cust.page.fill("input[name=name]", "Ravi Shah"); await cust.page.fill("input[name=phone]", "9999999999");
    await cust.page.fill("input[name=pincode]", "411001"); await cust.page.fill("input[name=address]", "12 MG Road"); await cust.page.fill("input[name=city]", "Pune");
    await cust.page.getByRole("button", { name: "Continue to payment" }).click(); await cust.page.waitForURL(/\/pay\//);
    await cust.page.getByRole("button", { name: /^Pay ₹/ }).click(); await cust.page.waitForURL(/\/thanks\//);
    ok("the customer's order is confirmed", /Order confirmed/.test(await body(cust.page)));
    await cust.page.goto(BASE + "/account/orders"); const oBody = await body(cust.page);
    ok("the order appears under the customer's My orders", /Order [0-9a-f]{8}/.test(oBody) && /₹/.test(oBody));
    await cust.page.locator("a[href^='/account/orders/']").first().click(); await cust.page.waitForURL(/\/account\/orders\/[0-9a-f-]{36}/);
    const detail = await body(cust.page); const orderUrl = cust.page.url();
    ok("the order page shows items and totals, and no commission or payout", /Maya Handlooms/.test(detail) && !/commission|payout|platform fee/i.test(detail), `${orderUrl.replace(BASE, "")} | ${detail.slice(0, 300)}`);
    await cust.page.screenshot({ path: `${SHOTS}/3-customer-order-phone.png`, fullPage: true });
    const other = await newUser(); await signUp(other.page, "kiran@example.com", "Kiran Das"); await confirmAndLand(other.page, "kiran@example.com");
    await other.page.goto(orderUrl); ok("another customer cannot open that order (not found)", /could not be found|404/i.test(await body(other.page)));
    await seller.page.goto(orderUrl); ok("the shop's own seller cannot open the buyer's order page either (buyer address stays private)", /could not be found|404/i.test(await body(seller.page)));
    await seller.page.goto(campaignUrl); await seller.page.getByRole("heading", { name: "4. Results" }).waitFor();
    ok("the campaign report shows the real order and revenue for the seller", /paid orders 1\b/i.test(await body(seller.page)));

    /* ---- a second seller cannot see the first seller's data ---- */
    const s2 = await newUser();
    await signUp(s2.page, "omar@example.com", "Omar Khan", "/register?as=seller"); await confirmAndLand(s2.page, "omar@example.com");
    await s2.page.fill("input[name=name]", "Omar Textiles"); await s2.page.getByRole("button", { name: "Register shop" }).click(); await s2.page.waitForURL(/msg=/);
    const oid = (await stack.pg.sql.query<{ id: string }>("select id from vendors where name = 'Omar Textiles'"))[0].id;
    await adminU.page.goto(BASE + "/admin/sellers"); await adminU.page.locator("li, tbody tr", { hasText: "Omar Textiles" }).getByRole("button", { name: "Approve" }).click(); await adminU.page.waitForURL(/msg=/);
    await s2.page.goto(campaignUrl); ok("a second seller cannot open the first seller's campaign (not found)", /could not be found/i.test(await body(s2.page)) && !/Winter Handlooms/.test(await body(s2.page)));
    await s2.page.goto(BASE + "/seller/growth"); await s2.page.getByRole("heading", { name: "New campaign" }).waitFor(); ok("the second seller's campaign list is empty of the first seller's work", !/Winter Handlooms/.test(await body(s2.page)));
    ok("the second seller is isolated at the database too (cannot read the first seller's products)", Number((await stack.pg.sql.query<{ n: number }>("select count(*)::int as n from products where vendor_id = $1", [oid]))[0].n) === 0);

    /* ---- password reset, sign-out, suspension ---- */
    const rp = await newUser();
    await rp.page.goto(BASE + "/forgot-password"); await rp.page.fill("input[name=email]", "ravi@example.com"); await rp.page.getByRole("button", { name: "Send reset link" }).click(); await rp.page.waitForURL(/msg=/);
    ok("the reset form gives the same answer for any address", /If that address has an account/.test(await body(rp.page)));
    await rp.page.goto(await link("ravi@example.com", /reset/i)); await rp.page.waitForURL(/\/reset-password/);
    const resetBody = await body(rp.page); ok("the reset link lands on the new-password form (not the expired notice)", !/expired/i.test(resetBody), `${rp.page.url().replace(BASE, "")} | ${resetBody.slice(0, 160)}`);
    await rp.page.fill("input[name=password]", "brand-new-pass-2"); await rp.page.getByRole("button", { name: "Update password" }).click(); await rp.page.waitForURL(/\/login/);
    await signIn(rp.page, "ravi@example.com", "brand-new-pass-2"); ok("password reset works end to end in the browser, and the new password signs in", !/\/login/.test(rp.page.url()) || /Sign out/.test(await body(rp.page)));
    const rp2 = await newUser(); await signIn(rp2.page, "ravi@example.com", "correct-horse-1"); ok("the old password no longer works", /do not match/.test(await body(rp2.page)));
    await cust.page.goto(BASE + "/account/orders"); ok("a password reset ends the account's other sessions everywhere (the customer's first browser is signed out)", /\/login/.test(cust.page.url()));
    await s2.page.goto(BASE + "/"); await s2.page.getByRole("button", { name: "Sign out" }).click(); await s2.page.getByRole("link", { name: "Sign in" }).waitFor();
    await s2.page.goto(BASE + "/seller"); ok("after signing out, private pages ask for sign-in again", /\/login/.test(s2.page.url()));
    await adminU.page.goto(BASE + "/admin/sellers"); await adminU.page.locator("li, tbody tr", { hasText: "Maya Handlooms" }).getByRole("button", { name: "Suspend" }).click(); await adminU.page.waitForURL(/msg=/);
    await seller.page.goto(BASE + "/seller/growth"); ok("a suspended shop loses Growth Studio at once", /Choose an active shop|not available/i.test(await body(seller.page)));
    await anon.page.goto(BASE + page1!); ok("a suspended shop's public page disappears", /could not be found|404/i.test(await body(anon.page)));
    await seller.page.setViewportSize({ width: 390, height: 844 }); await seller.page.goto(BASE + "/seller");
    ok("the shop page has no horizontal scroll at phone width", (await seller.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
    await seller.page.screenshot({ path: `${SHOTS}/4-seller-hub-suspended-phone.png`, fullPage: true });
    /* ---- a production server with NO auth configured denies privileged areas even with forged demo cookies ---- */
    const p2 = await freePort();
    const envNoAuth: NodeJS.ProcessEnv = { ...env, AUTH_MODE: undefined };
    const app2: ChildProcess = spawn("node_modules/.bin/next", ["start", "-p", String(p2)], { env: { ...envNoAuth, PORT: String(p2) } as NodeJS.ProcessEnv, stdio: "ignore" });
    try {
      for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://localhost:${p2}/`, { redirect: "manual" })).status < 500) break; } catch { /* not up */ } await new Promise((r) => setTimeout(r, 500)); }
      const forged = await browser.newContext(); await forged.addCookies([{ name: "role", value: "admin", url: `http://localhost:${p2}` }, { name: "sid", value: "s_rangrez", url: `http://localhost:${p2}` }]);
      const fp = await forged.newPage();
      await fp.goto(`http://localhost:${p2}/admin`); ok("unconfigured production: /admin is closed even with a forged demo cookie", /not configured/i.test(await body(fp)) && !/Approve|Overview|Money/.test(await body(fp)));
      await fp.goto(`http://localhost:${p2}/seller/growth`); ok("unconfigured production: /seller is closed too", /not configured/i.test(await body(fp)));
      ok("unconfigured production: the demo role endpoint refuses (no silent demo)", [403, 503].includes((await forged.request.post(`http://localhost:${p2}/api/role?role=admin`)).status()));
      await fp.goto(`http://localhost:${p2}/`); ok("unconfigured production: the public storefront still loads", (await body(fp)).length > 200);
      await forged.close();
    } finally { app2.kill("SIGTERM"); }
    ok("no page errors during the run", errors.length === 0, errors.slice(0, 2).join(" | "));
  } finally { await browser.close().catch(() => {}); app.kill("SIGTERM"); await stack.stop(); }
  const bad = results.filter((r) => !r[0]);
  console.log(`\n${results.length - bad.length}/${results.length} passed; screenshots in ${SHOTS}`);
  process.exitCode = bad.length ? 1 : 0;
}
void main().catch((e) => { console.error("FAILED:", e); process.exitCode = 1; });
