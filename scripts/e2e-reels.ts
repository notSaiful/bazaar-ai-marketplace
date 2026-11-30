/**
 * The four required journeys on REAL accounts (production build + real Supabase Auth + real PostgreSQL, all local), in a real browser:
 *  navigation (footer to the Seller Portal, register, redirects), seller (upload a reel, tag, submit, wait for approval, publish, see performance),
 *  administrator (review, approve, report, remove, audit) and customer (watch a reel, open the tagged product, buy it, see the order),
 *  plus the boundaries between two sellers, customers and the admin centre.   npm run e2e:reels   (needs npm run build first)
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
const SHOTS = process.env.SHOTS_DIR ?? "/tmp/bazaar-shots-reels"; mkdirSync(SHOTS, { recursive: true });
const PW = "correct-horse-1";

async function main() {
  if (!existsSync(".next/BUILD_ID")) throw new Error("Run npm run build first");
  S.resetDemo();
  const port = await freePort(), BASE = `http://localhost:${port}`;
  const stack = await startAuthStack({ siteUrl: BASE });
  await seedPostgres(stack.pg.sql);
  const q = stack.pg.sql.query;
  const env = { ...process.env, PORT: String(port), AUTH_MODE: "supabase", SUPABASE_URL: stack.supabaseUrl, SUPABASE_PUBLISHABLE_KEY: stack.anonKey, DATABASE_URL: stack.pg.url, SITE_URL: BASE, SHARED_STATE: "off", AI_PROVIDER: "mock", NODE_ENV: "production" as const };
  mkdirSync(".local/logs", { recursive: true });
  const log = openSync(".local/logs/app-e2e-reels.log", "w");
  const app: ChildProcess = spawn("node_modules/.bin/next", ["start", "-p", String(port)], { env, stdio: ["ignore", log, log] });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + "/login", { redirect: "manual" })).status < 500) break; } catch { /* not up */ } await new Promise((r) => setTimeout(r, 500)); }
    const errors: string[] = [];
    const open = async (viewport = { width: 1280, height: 900 }) => { const ctx = await browser.newContext({ viewport, ...(viewport.width < 700 ? { isMobile: true, hasTouch: true } : {}) }); const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push("pageerror: " + e.message)); return { ctx, page }; };
    const body = async (p: Page) => { await p.waitForLoadState("networkidle").catch(() => {}); return (await p.locator("body").innerText()).replace(/\s+/g, " "); };
    /** Wait until React has attached to an element (a file input chosen before hydration would be ignored). */
    const hydrated = (p: Page, sel: string) => p.waitForFunction((x) => { const e = document.querySelector(x); return !!e && Object.keys(e).some((k) => k.startsWith("__react")); }, sel, { timeout: 20000 });
    const mailLink = async (email: string, re: RegExp) => { const m = await stack.mail.waitFor((x) => x.to.includes(email) && re.test(x.subject)); return /https?:\/\/[^\s"'<>]+verify[^\s"'<>]+/.exec(m.body)![0].replace(/&amp;/g, "&"); };
    async function signIn(p: Page, email: string, next = "") {
      await p.goto(BASE + "/login" + next); await p.fill("input[name=email]", email); await p.fill("input[name=password]", PW); await p.getByRole("button", { name: "Sign in" }).click();
      await Promise.race([p.waitForURL((u) => !/\/login(\?|$)/.test(u.toString()), { timeout: 10000 }), p.getByRole("alert").waitFor({ timeout: 10000 })]).catch(() => {}); await p.waitForLoadState("networkidle").catch(() => {});
    }
    /** Quick confirmed account through the auth API (the sign-up page itself is exercised once, below). */
    async function account(email: string) {
      await fetch(`${stack.authUrl}/signup`, { method: "POST", headers: { "content-type": "application/json", apikey: stack.anonKey }, body: JSON.stringify({ email, password: PW }) });
      await fetch(await mailLink(email, /confirm/i), { redirect: "manual" });
      return (await q<{ id: string }>("select id from auth.users where email = $1", [email]))[0].id;
    }

    /* ======================= navigation journey ======================= */
    const g = await open();
    await g.page.goto(BASE + "/"); let t = await body(g.page);
    ok("the public header has no portal selector (no role or portal dropdown)", (await g.page.locator("header select").count()) === 0 && !(await g.page.locator("header").getByText(/^(Selling|Admin)$/).count()));
    const footer = g.page.locator("footer");
    ok("the footer offers Sell on Bazaar and Seller Portal", (await footer.getByRole("link", { name: "Sell on Bazaar" }).count()) === 1 && (await footer.getByRole("link", { name: "Seller Portal" }).count()) === 1);
    ok("the footer never links to the admin area", (await footer.locator("a[href^='/admin']").count()) === 0 && !/Admin Control/.test(await footer.innerText()));
    await footer.getByRole("link", { name: "Sell on Bazaar" }).click(); await g.page.waitForURL(/\/sell$/); t = await body(g.page);
    ok("a visitor who follows the footer link gets the seller pitch with Register and Sign in", /Register as a seller/.test(t) && /sign in/i.test(t));
    await g.page.screenshot({ path: `${SHOTS}/1-sell-landing.png`, fullPage: true });
    await g.page.goto(BASE + "/seller"); ok("the Seller Portal asks an anonymous visitor to sign in and remembers where they were going", /\/login\?next=%2Fseller/.test(g.page.url()));
    await g.page.goto(BASE + "/seller/reels"); ok("a deep link keeps its destination through sign-in", /\/login\?next=%2Fseller%2Freels/.test(g.page.url()));
    await g.page.goto(BASE + "/sell"); await g.page.getByRole("link", { name: "Register as a seller" }).click(); await g.page.waitForURL(/\/register\?as=seller/);
    await g.page.fill("input[name=name]", "Maya Rao"); await g.page.fill("input[name=email]", "maya@example.com"); await g.page.fill("input[name=password]", PW);
    await g.page.getByRole("button", { name: "Create account" }).click(); await g.page.waitForURL(/\/login/);
    await g.page.goto(await mailLink("maya@example.com", /confirm/i)); await g.page.waitForLoadState("networkidle");
    ok("after confirming the email a new seller lands on shop onboarding (through /sell)", /\/seller\/onboarding/.test(g.page.url()) && /Open your shop/.test(await body(g.page)));
    await g.page.fill("input[name=name]", "Reel Studio Shop"); await g.page.fill("input[name=city]", "Jaipur"); await g.page.getByRole("button", { name: "Register shop" }).click(); await g.page.waitForURL(/\/seller\?msg=/);
    await g.page.getByText(/Shop status/).waitFor({ timeout: 20000 }); t = await body(g.page);
    ok("a pending seller sees their application status inside the portal and is told what they can do", /waiting for approval/i.test(t) && /Shop status: pending/i.test(t), t.slice(0, 600));
    ok("the Seller Portal has its own shell: no shopping search or cart", (await g.page.locator("header input[type=search], header [data-cart-target]").count()) === 0 && /Back to the marketplace/.test(t));
    await g.page.goto(BASE + "/sell"); ok("a signed-in seller following Sell on Bazaar goes straight to the portal", /\/seller$/.test(g.page.url()));
    await g.page.goto(BASE + "/seller/reels"); t = await body(g.page);
    ok("a pending shop sees Reels but cannot publish yet (it can prepare)", /Reels/.test(t) && /waiting for approval/i.test(t));

    /* ---- the platform administrator ---- */
    const adminEmail = "ops@example.com"; const opsId = await account(adminEmail);
    await stack.admin(`/admin/users/${opsId}`, { method: "PUT", body: JSON.stringify({ app_metadata: { role: "admin" } }) });
    const ad = await open(); await signIn(ad.page, adminEmail, "?next=/admin");
    ok("the administrator reaches the Admin Control Centre in its own shell", /\/admin/.test(ad.page.url()) && /Admin Control Centre/.test(await body(ad.page)));
    await ad.page.goto(BASE + "/admin/sellers"); // shop approval lives on the Shops page since the admin overview became the executive summary
    await ad.page.locator('form:has(input[aria-label="Reason for Reel Studio Shop"])').getByRole("button", { name: "Approve" }).click(); await ad.page.waitForURL(/msg=/);   // the seeded queue also holds other applicants
    ok("the administrator approves the new shop", /Shop is now active/.test(await body(ad.page)));
    await g.page.goto(BASE + "/seller"); const sellerHome = await body(g.page); ok("the seller now sees an active shop", /Shop status: active/i.test(sellerHome));

    /* ---- a second seller, a customer ---- */
    const bOwner = await account("ben@example.com"); const vB = (await q<{ id: string }>("insert into vendors (owner_id, name, slug, status, commission_bps) values ($1,'Ben Wares','ben-wares','active',1000) returning id", [bOwner]))[0].id;
    const vA = (await q<{ id: string }>("select id from vendors where name = 'Reel Studio Shop'"))[0].id;
    const prod = async (v: string, title: string, price = 49900) => (await q<{ id: string }>("insert into products (vendor_id, title, category, price_paise, mrp_paise, stock, status, images) values ($1,$2,'home',$3,$3,10,'live',array['/products/p_09-800.webp']) returning id", [v, title, price]))[0].id;
    const [pA, pA2, pB] = [await prod(vA, "Brass Lamp Reel Special"), await prod(vA, "Clay Diya Pair"), await prod(vB, "Ben's Shawl")];
    await account("asha@example.com");

    /* ======================= seller journey ======================= */
    await g.page.goto(BASE + "/seller"); ok("the Seller Portal overview is real: live products counted from the database", /Live products/.test(await body(g.page)) && /Orders to handle/.test(await body(g.page)));
    await g.page.goto(BASE + "/seller/reels"); t = await body(g.page);
    ok("the Reels Studio starts empty with an honest empty state", /No reels yet/.test(t) && !/Viewers/.test(t));
    await g.page.getByRole("link", { name: "Create your first reel" }).click(); await g.page.waitForURL(/\/seller\/reels\/new/);
    await g.page.screenshot({ path: `${SHOTS}/2-studio-new.png`, fullPage: true });
    await hydrated(g.page, "#reel-file"); await g.page.setInputFiles("#reel-file", "public/samples/ad_05.mp4");
    await g.page.getByText(/Uploaded and checked/).waitFor({ timeout: 30000 });
    ok("the upload is validated and acknowledged, and says it is not live", /not live yet/.test(await body(g.page)));
    await g.page.fill("#title", "Brass lamp, lit"); await g.page.fill("#caption", "A hand-finished lamp for the festival.");
    await g.page.getByLabel("Brass Lamp Reel Special").check();
    await g.page.getByRole("button", { name: "Save draft" }).click(); await g.page.waitForURL(/\/seller\/reels\?msg=/);
    t = await body(g.page); ok("saving as a draft keeps it private and says so", /Draft saved/.test(t) && /Draft/.test(t) && /Only you can see this/.test(t));
    ok("a draft reel is not on the public feed", !/Brass lamp, lit/.test(await (await g.ctx.request.get(BASE + "/reels")).text()));
    await g.page.getByRole("link", { name: "Edit", exact: true }).first().click(); await g.page.waitForURL(/\/seller\/reels\/[0-9a-f-]{36}/);
    const reelId = g.page.url().split("/reels/")[1].split("?")[0];
    await g.page.getByRole("button", { name: "Save and submit for review" }).click(); await g.page.waitForURL(/\/seller\/reels\?msg=/);
    ok("submitting sends it to review (not live)", /Submitted/.test(await body(g.page)) && /In review/.test(await body(g.page)));
    ok("an unpublished reel's video is not served to the public", (await (await fetch(`${BASE}/api/reels/media/${(await q<{ v: string }>("select video_media_id as v from reels where id = $1", [reelId]))[0].v}`)).status) === 404);

    /* ---- boundaries between sellers ---- */
    const b = await open(); await signIn(b.page, "ben@example.com", "?next=/seller/reels");
    ok("Seller B sees only their own (empty) Reels Studio", /No reels yet/.test(await body(b.page)));
    await b.page.goto(`${BASE}/seller/reels/${reelId}`); ok("Seller B cannot open Seller A's reel (it looks like it does not exist)", /could not be found|not found/i.test(await body(b.page)));
    const vidA = (await q<{ v: string }>("select video_media_id as v from reels where id = $1", [reelId]))[0].v;
    ok("Seller B cannot read Seller A's unpublished video", (await b.ctx.request.get(`${BASE}/api/reels/media/${vidA}`)).status() === 404);
    const up = await b.ctx.request.post(`${BASE}/api/seller/reels/upload`, { multipart: { shop: vA, video: { name: "x.mp4", mimeType: "video/mp4", buffer: Buffer.from("x") } } });
    ok("Seller B cannot upload into Seller A's shop", up.status() >= 400 && (await q("select 1 from reel_media where vendor_id = $1", [vB])).length === 0);
    await b.page.goto(BASE + "/seller/reels/new"); await hydrated(b.page, "#reel-file"); await b.page.setInputFiles("#reel-file", "public/samples/ad_06.mp4"); await b.page.getByText(/Uploaded and checked/).waitFor({ timeout: 30000 });
    await b.page.fill("#title", "Ben tries to tag"); const stolen = await b.page.evaluate(async ({ pa }) => { const f = document.querySelector("form:has(#reel-file)")!; const cb = document.createElement("input"); cb.type = "checkbox"; cb.name = "products"; cb.value = pa; cb.checked = true; f.appendChild(cb); return true; }, { pa: pA });
    await b.page.getByRole("button", { name: "Save draft" }).click(); await b.page.getByText(/only tag your own products/i).waitFor({ timeout: 15000 }).catch(() => {});
    t = await body(b.page);
    ok("Seller B cannot tag Seller A's product (the database refuses it)", stolen && /only tag your own products/i.test(t) && (await q("select 1 from reel_products where product_id = $1", [pA])).length === 1);
    const cu = await open(); await signIn(cu.page, "asha@example.com");
    await cu.page.goto(BASE + "/seller"); ok("a customer without a shop is sent to onboarding, not the portal", /\/seller\/onboarding/.test(cu.page.url()));
    await cu.page.goto(BASE + "/seller/reels"); ok("a customer cannot reach Reels Studio", /\/seller\/onboarding/.test(cu.page.url()));
    await cu.page.goto(BASE + "/admin/reels"); t = await body(cu.page); ok("a customer cannot open the admin Reels page", /Administrators only/.test(t) && !/Approve/.test(t));
    await b.page.goto(BASE + "/admin/reels"); ok("a seller cannot open the admin Reels page", /Administrators only/.test(await body(b.page)));

    /* ======================= administrator journey ======================= */
    await ad.page.goto(BASE + "/admin/reels"); t = await body(ad.page);
    ok("the administrator sees the submission with its video, shop and tagged product", /Brass lamp, lit/.test(t) && /Reel Studio Shop/.test(t) && /Brass Lamp Reel Special/.test(t) && (await ad.page.locator("video").count()) >= 1);
    await ad.page.screenshot({ path: `${SHOTS}/3-admin-queue.png`, fullPage: true });
    await ad.page.getByLabel("Reason for Brass lamp, lit").fill("Please show it lit."); await ad.page.getByRole("button", { name: "Reject" }).click(); await ad.page.waitForURL(/msg=/);
    ok("the administrator rejects with a reason", /Rejected/.test(await body(ad.page)));
    await g.page.goto(BASE + "/seller/reels"); t = await body(g.page);
    ok("the seller sees the decision and the reason, and was notified", /Not approved/.test(t) && /Please show it lit/.test(t) && (await q("select 1 from notifications where kind = 'reel' and title like '%not approved%'")).length === 1);
    await g.page.getByRole("link", { name: "Edit", exact: true }).first().click(); await g.page.fill("#caption", "A hand-finished lamp, lit for the festival."); await g.page.getByRole("button", { name: "Save and submit for review" }).click(); await g.page.waitForURL(/\/seller\/reels\?msg=/);
    await ad.page.goto(BASE + "/admin/reels"); await ad.page.getByRole("button", { name: "Approve" }).first().click(); await ad.page.waitForURL(/msg=/);
    ok("the administrator approves the resubmission", /Approved/.test(await body(ad.page)));
    await g.page.goto(BASE + "/seller/reels"); t = await body(g.page);
    ok("the seller sees Approved: not live until they publish", /Approved/.test(t) && !/Live/.test(t.replace(/Live products/g, "")) && !/Brass lamp, lit/.test(await (await g.ctx.request.get(BASE + "/reels")).text()));
    await g.page.getByRole("button", { name: "Publish", exact: true }).click(); await g.page.waitForURL(/msg=/);
    ok("the seller publishes it and it is live", /Your reel is live/.test(await body(g.page)));

    /* ======================= customer journey ======================= */
    const c = await open({ width: 390, height: 844 }); await signIn(c.page, "asha@example.com");
    await c.page.goto(BASE + "/"); await c.page.getByRole("navigation", { name: "Tabs" }).getByRole("link", { name: "Reels" }).click(); await c.page.waitForURL(/\/reels/);
    await c.page.waitForFunction(() => { const v = document.querySelector("video"); return !!v && v.readyState >= 2; }, null, { timeout: 20000 }).catch(() => {});
    t = await body(c.page);
    ok("the customer opens Reels from the tab bar and sees the seller's reel with seller name, caption and tagged product", /Reel Studio Shop/.test(t) && /hand-finished lamp, lit/.test(t) && /Brass Lamp Reel Special/.test(t) && /₹499/.test(t));
    ok("the video is served from the database with range support", await (async () => { const v = (await q<{ v: string }>("select video_media_id as v from reels where id = $1", [reelId]))[0].v; const r = await fetch(`${BASE}/api/reels/media/${v}`, { headers: { range: "bytes=0-99" } }); return r.status === 206 && /^bytes 0-99\//.test(r.headers.get("content-range") ?? "") && (await r.arrayBuffer()).byteLength === 100; })());
    ok("the first reel's video plays", await c.page.evaluate(() => { const v = document.querySelector("video"); return !!v && v.readyState >= 2 && !v.error; }));
    ok("no horizontal scroll on Reels at phone width", (await c.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
    await c.page.screenshot({ path: `${SHOTS}/4-reels-phone.png` });
    await c.page.getByRole("button", { name: "Like", exact: true }).click(); await c.page.getByRole("button", { name: "Liked" }).waitFor();
    for (let i = 0; i < 30 && (await q<{ n: number }>("select count(*)::int as n from reel_likes"))[0].n < 1; i++) await new Promise((r) => setTimeout(r, 200));   // the like is sent in the background
    await c.page.reload(); await c.page.waitForLoadState("networkidle");
    ok("a like is saved for the customer and counted once", (await c.page.getByRole("button", { name: "Liked" }).count()) === 1 && (await q<{ n: number }>("select count(*)::int as n from reel_likes"))[0].n === 1);
    await c.page.getByRole("button", { name: "Save reel", exact: true }).click(); await c.page.getByRole("button", { name: "Saved" }).waitFor();
    await c.page.getByRole("button", { name: "Report this reel" }).click(); await c.page.getByPlaceholder(/Tell the moderators/).fill("This looks misleading to me"); await c.page.getByRole("button", { name: "Send report" }).click();
    await c.page.getByText(/A moderator will look at it/).waitFor({ timeout: 10000 }).catch(() => {});
    ok("the customer can report a reel", await c.page.getByText(/A moderator will look at it/).isVisible().catch(() => false) && (await q<{ n: number }>("select count(*)::int as n from reel_reports"))[0].n === 1, `toast=${(await c.page.locator("[role=status]").allInnerTexts()).join("|")} dialog=${await c.page.getByRole("dialog").count()}`);
    await c.page.getByRole("link", { name: /View product/ }).first().click(); await c.page.waitForURL(/\/product\/[0-9a-f-]{36}/);
    await c.page.getByRole("heading", { name: "Brass Lamp Reel Special" }).waitFor({ timeout: 15000 });
    ok("View product opens the tagged product", /Brass Lamp Reel Special/.test(await body(c.page)) && c.page.url().includes(pA), c.page.url() + " " + (await body(c.page)).slice(0, 160));
    await c.page.getByRole("button", { name: "Add to cart" }).first().click(); await c.page.getByRole("dialog", { name: "Shopping cart" }).getByText("Brass Lamp Reel Special").first().waitFor({ timeout: 15000 });
    await c.page.goto(BASE + "/checkout"); await c.page.locator("#name").waitFor();
    await c.page.fill("#name", "Asha"); await c.page.fill("#phone", "9999999999"); await c.page.fill("#address", "14 Baner Road"); await c.page.fill("#city", "Pune"); await c.page.fill("#pincode", "411045");
    await c.page.getByRole("button", { name: /Continue/ }).click(); await c.page.waitForURL(/\/pay\//);
    await c.page.getByRole("button", { name: /^Pay ₹/ }).click(); await c.page.waitForURL(/\/account\/orders\/[0-9a-f-]{36}\?paid=1/, { timeout: 20000 });
    t = await body(c.page);
    ok("the customer completes checkout and sees the order from the seller", /Payment received/.test(t) && /Reel Studio Shop/.test(t) && /Brass Lamp Reel Special/.test(t));
    await c.page.screenshot({ path: `${SHOTS}/5-order-phone.png`, fullPage: true });

    /* ---- the seller sees real performance; nothing is inflated ---- */
    await fetch(`${BASE}/api/reels/${reelId}/event`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify({ kind: "view" }) });
    for (let i = 0; i < 5; i++) await fetch(`${BASE}/api/reels/${reelId}/event`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "view" }) });
    await g.page.goto(BASE + "/seller/reels"); t = await body(g.page);
    const views = (await q<{ n: number }>("select count(*)::int as n from reel_events where kind = 'view'"))[0].n;
    ok("repeated anonymous requests (with or without cookies) and a cross-site request do not inflate views: one actor counts once per day", views === 2, `views=${views}`);
    ok("the seller sees real performance numbers for the reel", /Viewers/.test(t) && /Likes/.test(t) && (await g.page.locator("dl[aria-label^='Performance'] dd").allInnerTexts()).join(",").includes("1"));
    ok("a product click from the reel was recorded", (await q<{ n: number }>("select count(*)::int as n from reel_events where kind = 'product_click'"))[0].n === 1 && (await q("select 1 from reel_events where kind='view' and actor like 'v:%'")).length >= 1);
    const evt = await fetch(`${BASE}/api/reels/${reelId}/toggle`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "like" }) });
    ok("an anonymous request cannot like", evt.status === 401);
    ok("a cross-site like is refused", (await c.ctx.request.post(`${BASE}/api/reels/${reelId}/toggle`, { headers: { origin: "https://evil.example" }, data: { kind: "like" } })).status() === 403);

    /* ---- moderation of reports and removal ---- */
    await ad.page.goto(BASE + "/admin/reels"); t = await body(ad.page);
    ok("the administrator sees the shopper's report", /Reports from shoppers \(1\)/.test(t) && /looks misleading/.test(t));
    await ad.page.getByLabel("Note or reason").fill("Not misleading after review"); await ad.page.getByRole("button", { name: "Dismiss" }).click(); await ad.page.waitForURL(/msg=/);
    ok("the administrator dismisses the report", /Report dismissed/.test(await body(ad.page)));
    await ad.page.goto(BASE + "/admin/reels?tab=published"); await ad.page.getByLabel("Reason for Brass lamp, lit").fill("Misleading price claims"); await ad.page.getByRole("button", { name: "Remove" }).first().click(); await ad.page.waitForURL(/msg=/);
    ok("the administrator removes a live reel with a reason", /Removed from the feed/.test(await body(ad.page)));
    ok("a removed reel disappears from the public feed and its video", !/Brass lamp, lit/.test(await (await fetch(BASE + "/reels")).text()) && (await fetch(`${BASE}/api/reels/media/${vidA}`)).status === 404);
    await g.page.goto(BASE + "/seller/reels"); t = await body(g.page);
    ok("the seller sees it was removed and why", /Removed/.test(t) && /Misleading price claims/.test(t) && !(await g.page.getByRole("link", { name: "Edit", exact: true }).count()));
    await ad.page.goto(BASE + "/admin/reels"); t = await body(ad.page);
    ok("every decision is in the audit trail with its reason", /approve/.test(t) && /reject/.test(t) && /remove/.test(t) && /Misleading price claims/.test(t) && (await q("select 1 from audit_log where action like 'reel:%'")).length >= 4);
    await ad.page.screenshot({ path: `${SHOTS}/6-admin-after.png`, fullPage: true });

    /* ---- mobile studio ---- */
    const m = await open({ width: 390, height: 844 }); await signIn(m.page, "maya@example.com", "?next=/seller/reels"); await body(m.page);
    ok("no horizontal scroll in the Reels Studio at phone width", (await m.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
    await m.page.screenshot({ path: `${SHOTS}/7-studio-phone.png`, fullPage: true });
    void pA2; void pB;
    ok("no page errors during the run", errors.length === 0, errors.slice(0, 2).join(" | "));
  } finally { await browser.close().catch(() => {}); app.kill("SIGTERM"); await stack.stop(); }
  const bad = results.filter((r) => !r[0]);
  console.log(`\n${results.length - bad.length}/${results.length} passed; screenshots in ${SHOTS}`);
  process.exitCode = bad.length ? 1 : 0;
}
void main().catch((e) => { console.error("FAILED:", e); process.exitCode = 1; });
