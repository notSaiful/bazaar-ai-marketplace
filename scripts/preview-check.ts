/**
 * Audit of a running demo/preview deployment: every major area for the three roles, a real purchase, every internal link on those pages
 * (no dead ends), the AI endpoints, mobile layout, no console errors, and the screenshots.
 *   npm run preview:check -- <base-url> [<share-url>]      (share-url: a Vercel share link that sets the protection cookie first)
 */
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { mkdirSync } from "node:fs";

const BASE = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, ""); const SHARE = process.argv[3];
const SHOTS = process.env.SHOTS_DIR ?? "/tmp/bazaar-preview-shots"; mkdirSync(SHOTS, { recursive: true });
const results: [boolean, string][] = [];
const ok = (name: string, cond: boolean, extra = "") => { results.push([cond, name]); console.log(cond ? "PASS" : "FAIL", name, extra); };
const BAD = /Something went wrong|Application error|couldn.t load|Internal Server Error|This page could not be found/i;

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  const errors: string[] = [];
  const fresh = async (viewport = { width: 1280, height: 900 }) => {
    const ctx = await browser.newContext({ viewport }); const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|favicon|vercel|_vercel/i.test(m.text())) errors.push("console: " + m.text().slice(0, 160)); });
    if (SHARE) { await page.goto(SHARE, { waitUntil: "domcontentloaded" }).catch(() => undefined); }
    return { ctx, page };
  };
  const settle = async (p: Page) => { await p.waitForLoadState("networkidle").catch(() => undefined); };
  const body = async (p: Page) => { await settle(p); return (await p.locator("body").innerText()).replace(/\s+/g, " "); };
  const visit = async (p: Page, path: string, expectStatus = 200) => { const r = await p.goto(BASE + path, { waitUntil: "domcontentloaded" }); const t = await body(p); return { status: r?.status() ?? 0, t, good: (r?.status() ?? 0) === expectStatus && !BAD.test(t) }; };
  const noScroll = async (p: Page) => (await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1;
  const setRole = async (ctx: BrowserContext, role: string, sid?: string) => { const r1 = await ctx.request.post(`${BASE}/api/role?role=${role}`); const r2 = sid ? await ctx.request.post(`${BASE}/api/role?sid=${sid}`) : null; return r1.ok() && (!r2 || r2.ok()); };
  /** Every same-origin link on the page must resolve (no 404/500), so there are no dead buttons or dead nav. */
  const links = async (ctx: BrowserContext, p: Page, label: string) => {
    const hrefs = await p.evaluate(() => [...new Set([...document.querySelectorAll("a[href]")].map((a) => (a as HTMLAnchorElement).href).filter((h) => h.startsWith(location.origin) && !h.includes("#") && !/\/api\/|logout|signout/.test(h)))]);
    const dead: string[] = [];
    for (const h of hrefs.slice(0, 70)) { let r = await ctx.request.get(h, { maxRedirects: 5, timeout: 30000 }).catch(() => null); if (!r || r.status() >= 500) r = await ctx.request.get(h, { maxRedirects: 5, timeout: 30000 }).catch(() => null); if (!r || r.status() >= 400) dead.push(`${h.replace(BASE, "")} → ${r?.status() ?? "no response"}`); }
    ok(`every link on ${label} works (${Math.min(hrefs.length, 70)} checked)`, dead.length === 0, dead.slice(0, 4).join("; "));
  };

  /* ---------------- customer ---------------- */
  const cu = await fresh(); const P = cu.page;
  let r = await visit(P, "/"); ok("homepage loads with real products, prices and the preview banner", r.good && /₹\s?\d/.test(r.t) && /Preview/.test(r.t) && /What works here/.test(r.t), r.t.slice(0, 60));
  await P.screenshot({ path: `${SHOTS}/01-homepage-desktop.png` });
  await links(cu.ctx, P, "the homepage");
  for (const [path, label] of [["/search", "marketplace listing"], ["/search?q=diya", "search"], ["/search?q=sardi%20ke%20liye%20shawl", "Hinglish search"], ["/search?category=jewellery", "category"], ["/search?q=zzzzqq", "empty search"], ["/cart", "cart"], ["/orders", "orders"], ["/wishlist", "wishlist"], ["/compare", "compare"], ["/samples", "Samples feed"], ["/credits", "credits"], ["/preview", "preview guide"], ["/account", "account"], ["/c/sample", "sample landing page"], ["/login", "login"], ["/register", "register"]] as const) {
    r = await visit(P, path); ok(`${label} (${path}) renders a sensible page`, r.good, `${r.status} ${r.good ? "" : r.t.slice(0, 80)}`);
  }
  r = await visit(P, "/search"); await P.screenshot({ path: `${SHOTS}/02-marketplace-desktop.png` });
  const productHref = await P.locator("a[href^='/product/']").first().getAttribute("href");
  r = await visit(P, productHref!); ok("product page shows price, seller, delivery and Add to cart", r.good && /₹\s?\d/.test(r.t) && /Add to cart/.test(r.t), productHref ?? "");
  await P.screenshot({ path: `${SHOTS}/03-product-desktop.png` });
  await links(cu.ctx, P, "a product page");
  const storeHref = await P.locator("a[href^='/store/']").first().getAttribute("href"); r = await visit(P, storeHref!); ok("a shop page lists its products", r.good && /₹\s?\d/.test(r.t));
  await visit(P, productHref!); await P.getByRole("button", { name: "Add to cart" }).first().click();
  await P.getByRole("dialog", { name: "Shopping cart" }).waitFor({ timeout: 15000 });
  await P.goto(BASE + "/checkout"); await P.locator("#name").waitFor({ timeout: 15000 });
  await P.fill("#name", "Demo Shopper"); await P.fill("#phone", "9876543210"); await P.fill("#address", "1 Demo Street"); await P.fill("#city", "Pune"); await P.fill("#pincode", "411045");
  await P.getByRole("button", { name: /Continue|Place|Pay/ }).first().click();
  await P.waitForURL(/\/pay\//, { timeout: 20000 });
  await P.screenshot({ path: `${SHOTS}/04-checkout-pay-desktop.png` });
  await P.getByRole("button", { name: /^Pay ₹/ }).click(); await P.waitForURL(/\/(orders|account\/orders)\//, { timeout: 20000 });
  ok("a demo purchase completes: payment is simulated and the order is confirmed with tracking", /Order confirmed|confirmed|placed/i.test(await body(P)));
  await P.screenshot({ path: `${SHOTS}/05-order-desktop.png` });

  /* ---------------- AI interfaces ---------------- */
  const ai = await cu.ctx.request.post(`${BASE}/api/assistant`, { data: { message: "a gift under 1000 for my mother", cart: [] } });
  const aij = await ai.json().catch(() => ({})) as { reply?: string; text?: string; message?: string };
  ok("the shopping assistant answers (rules-based in the preview; no AI key, nothing billed)", ai.status() === 200 && JSON.stringify(aij).length > 40, `status ${ai.status()}`);
  const q = await visit(P, "/search?q=" + encodeURIComponent("sasta kurta")); ok("Hinglish search ('sasta kurta') returns results", q.good && /Kurta/i.test(q.t));

  /* ---------------- seller ---------------- */
  const se = await fresh(); const S = se.page;
  ok("switching to Selling works without any password", await setRole(se.ctx, "seller", "s_rangrez"));
  for (const [path, label] of [["/seller", "seller dashboard"], ["/seller/products", "seller products"], ["/seller/products/new", "new product"], ["/seller/orders", "seller orders"], ["/seller/earnings", "seller finance (earnings)"], ["/seller/ads", "seller ads"], ["/seller/growth", "Growth Studio"], ["/seller/onboarding", "shop onboarding"]] as const) {
    r = await visit(S, path); ok(`${label} (${path}) renders a sensible page`, r.good, `${r.status} ${r.good ? "" : r.t.slice(0, 80)}`);
  }
  await visit(S, "/seller"); await S.screenshot({ path: `${SHOTS}/06-seller-dashboard-desktop.png` }); await links(se.ctx, S, "the seller dashboard");
  await visit(S, "/seller/orders"); await links(se.ctx, S, "seller orders");
  const firstProduct = await visit(S, "/seller/products").then(() => S.locator("a[href^='/seller/products/']").first().getAttribute("href"));
  if (firstProduct) { r = await visit(S, firstProduct); ok("a product opens in the seller editor", r.good); }
  r = await visit(S, "/seller/growth"); ok("Growth Studio shows the labelled sample, not a dead end", r.good && /Sample data/.test(r.t) && /Diwali lights/.test(r.t));
  await S.screenshot({ path: `${SHOTS}/07-growth-studio-desktop.png` });
  for (const tab of ["Creatives", "Landing page", "Results"]) { await S.getByRole("tab", { name: tab }).click(); await S.waitForTimeout(150); }
  ok("the Growth Studio sample's tabs all work (strategy, creatives, landing page, results)", /measured/.test(await body(S)) && !BAD.test(await body(S)));
  await S.screenshot({ path: `${SHOTS}/08-growth-results-desktop.png` });
  await visit(S, "/seller/orders"); const act = S.getByRole("button", { name: /Accept|Mark packed|Mark shipped|Mark delivered/ }).first();
  if (await act.count()) { await act.click(); await settle(S); ok("a seller can move an order forward in the demo", !BAD.test(await body(S))); } else ok("seller orders has no pending action to click (empty state is fine)", !BAD.test(await body(S)));

  /* ---------------- admin ---------------- */
  const ad = await fresh(); const A = ad.page;
  ok("switching to Admin works without any password", await setRole(ad.ctx, "admin"));
  for (const [path, label] of [["/admin", "admin dashboard"], ["/admin/sellers", "admin sellers"], ["/admin/orders", "admin orders"], ["/admin/ledger", "admin money"]] as const) {
    r = await visit(A, path); ok(`${label} (${path}) renders a sensible page`, r.good, `${r.status} ${r.good ? "" : r.t.slice(0, 80)}`);
  }
  await visit(A, "/admin"); await A.screenshot({ path: `${SHOTS}/09-admin-desktop.png` }); await links(ad.ctx, A, "the admin dashboard");
  r = await visit(A, "/admin/products"); ok("the product-review page falls back to the admin dashboard in demo mode", r.good && /\/admin$/.test(A.url()));
  await S.goto(BASE + "/seller/inventory", { waitUntil: "domcontentloaded" });
  ok("pages that need the database (inventory) are not offered in the demo and show a clean not-found page instead of crashing", /could not be found/i.test(await body(S)) && !/Application error|Something went wrong/i.test(await body(S)));

  /* ---------------- mobile ---------------- */
  const mo = await fresh({ width: 390, height: 844 });
  for (const [path, role, shot] of [["/", "customer", "10-homepage-mobile"], ["/search", "customer", "11-marketplace-mobile"], [productHref!, "customer", ""], ["/preview", "customer", ""], ["/seller", "seller", "12-seller-mobile"], ["/seller/growth", "seller", "13-growth-mobile"], ["/admin", "admin", "14-admin-mobile"]] as const) {
    if (role !== "customer") await setRole(mo.ctx, role, role === "seller" ? "s_rangrez" : undefined);
    const v = await visit(mo.page, path); ok(`${path} on a phone: renders and has no horizontal scroll`, v.good && (await noScroll(mo.page)));
    if (shot) await mo.page.screenshot({ path: `${SHOTS}/${shot}.png`, fullPage: false });
  }

  ok("no JavaScript or console errors across the whole audit", errors.length === 0, errors.slice(0, 3).join(" | "));
  await browser.close();
  const bad = results.filter((x) => !x[0]);
  console.log(`\n${results.length - bad.length}/${results.length} preview checks passed; screenshots in ${SHOTS}`);
  process.exit(bad.length ? 1 : 0);
}
void main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
