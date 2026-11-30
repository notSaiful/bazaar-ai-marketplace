/**
 * Scenario B in a real browser (production build, real Supabase Auth, real PostgreSQL): a customer returns one item of a delivered two-seller order with a photo,
 * the shop approves, the customer sends it back with tracking, the shop inspects and refunds part of the price, and the customer, the other seller, the
 * administrator and the ledger all agree. Strangers cannot see the return or its photo.
 *   npm run e2e:returns   (needs npm run build first)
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
const SHOTS = process.env.SHOTS_DIR ?? "/tmp/bazaar-shots-returns"; mkdirSync(SHOTS, { recursive: true });
const PW = "correct-horse-1";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function main() {
  if (!existsSync(".next/BUILD_ID")) throw new Error("Run npm run build first");
  S.resetDemo();
  const port = await freePort(), BASE = `http://localhost:${port}`;
  const stack = await startAuthStack({ siteUrl: BASE });
  const { productIds } = await seedPostgres(stack.pg.sql);
  const q = stack.pg.sql.query;
  const env = { ...process.env, PORT: String(port), AUTH_MODE: "supabase", SUPABASE_URL: stack.supabaseUrl, SUPABASE_PUBLISHABLE_KEY: stack.anonKey, DATABASE_URL: stack.pg.url, SITE_URL: BASE, SHARED_STATE: "off", AI_PROVIDER: "mock", NODE_ENV: "production" as const };
  mkdirSync(".local/logs", { recursive: true });
  const app: ChildProcess = spawn("node_modules/.bin/next", ["start", "-p", String(port)], { env, stdio: ["ignore", openSync(".local/logs/app-e2e-returns.log", "w"), openSync(".local/logs/app-e2e-returns.log", "a")] });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + "/login", { redirect: "manual" })).status < 500) break; } catch { /* not up */ } await new Promise((r) => setTimeout(r, 500)); }
    const errors: string[] = [];
    const open = async () => { const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } }); const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push("pageerror: " + e.message)); return { ctx, page }; };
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

    await account("ops@example.com", true); const ownerA = await account("ownera@example.com"); const ownerB = await account("ownerb@example.com");
    const asha = await account("asha@example.com"); await account("bela@example.com");
    const p1 = productIds.get("p_09")!, p2 = productIds.get("p_18")!;
    const vOf = async (p: string) => (await q<{ v: string }>("select vendor_id as v from products where id = $1", [p]))[0].v;
    const vA = await vOf(p1), vB = await vOf(p2);
    await q("insert into shop_members (vendor_id, user_id, role) values ($1,$2,'owner'), ($3,$4,'owner')", [vA, ownerA, vB, ownerB]);

    /* ---- a delivered two-seller order (set up directly; the purchase and fulfilment flows have their own tests) ---- */
    const co = (await q<{ r: { group_id: string; orders: { id: string; vendor_id: string }[] } }>("select create_checkout($1::jsonb, $2::jsonb, null, null) as r",
      [JSON.stringify({ name: "Asha", phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045", buyer_id: asha }), JSON.stringify([{ product_id: p1, qty: 2 }, { product_id: p2, qty: 1 }])]))[0].r;
    await q("select capture_payment($1::uuid, $2, '{}'::jsonb)", [co.group_id, "pay_" + co.group_id]);
    for (const o of co.orders) { await q("update orders set status = 'delivered' where id = $1", [o.id]); if (!(await q("select 1 from order_events where order_id = $1 and status = 'delivered'", [o.id])).length) await q("insert into order_events (order_id, status) values ($1,'delivered')", [o.id]); }
    const orderA = co.orders.find((o) => o.vendor_id === vA)!.id, orderB = co.orders.find((o) => o.vendor_id === vB)!.id;
    const stockBefore = Number((await q<{ s: number }>("select stock as s from products where id = $1", [p1]))[0].s);

    /* ---- the customer asks to return one of the two units, with a photo ---- */
    const C = await open(); await signIn(C.page, "asha@example.com", `?next=/account/orders/${co.group_id}`);
    let t = await body(C.page);
    ok("each delivered order offers Return items while the window is open", (await C.page.getByRole("link", { name: "Return items" }).count()) === 2, t.slice(0, 120));
    await C.page.goto(`${BASE}/account/returns/new?order=${orderA}`); await C.page.locator("select[name=reason]").waitFor();
    await C.page.getByRole("button", { name: "Send return request" }).click();
    ok("submitting without choosing anything is stopped by the form", /returns\/new/.test(C.page.url()));
    await C.page.locator("input[name=item]").first().check(); await C.page.locator("select[name=reason]").selectOption("damaged");
    await C.page.fill("textarea[name=details]", "One diya arrived cracked");
    await C.page.setInputFiles("input[name=photos]", { name: "crack.png", mimeType: "image/png", buffer: PNG });
    await C.page.screenshot({ path: `${SHOTS}/1-return-form.png`, fullPage: true });
    await C.page.getByRole("button", { name: "Send return request" }).click(); await C.page.waitForURL(/\/account\/returns\/[0-9a-f-]{36}\?msg=/, { timeout: 20000 });
    const rid = /returns\/([0-9a-f-]{36})/.exec(C.page.url())![1];
    t = await body(C.page);
    ok("the customer sees the request waiting for the seller, with the reason and the photo", /Waiting for the seller/.test(t) && /Arrived damaged/.test(t) && /cracked/.test(t) && (await C.page.locator('img[alt="Evidence photo 1"]').count()) === 1);
    ok("it is item-level: one unit of one seller's order", (await q<{ n: string }>("select sum(qty)::text as n from return_items where return_id = $1", [rid]))[0].n === "1" && (await q<{ s: string }>("select status::text as s from orders where id = $1", [orderB]))[0].s === "delivered");
    await C.page.screenshot({ path: `${SHOTS}/2-return-requested.png`, fullPage: true });

    /* ---- privacy ---- */
    const B = await open(); await signIn(B.page, "bela@example.com");
    const strangerPage = await B.page.goto(`${BASE}/account/returns/${rid}`); const strangerPhoto = await B.ctx.request.get(`${BASE}/api/returns/media/${(await q<{ id: string }>("select id from return_media where return_id = $1", [rid]))[0].id}`);
    ok("another customer cannot open the return or its photo", strangerPage?.status() === 404 && strangerPhoto.status() === 404);
    const anon = await fetch(`${BASE}/api/returns/media/${(await q<{ id: string }>("select id from return_media where return_id = $1", [rid]))[0].id}`);
    ok("a signed-out visitor cannot fetch the photo", anon.status === 404);

    /* ---- the other seller never sees it; the owner of the shop does ---- */
    const OB = await open(); await signIn(OB.page, "ownerb@example.com", "?next=/seller/returns"); t = await body(OB.page);
    ok("the other seller's returns page does not show it", !/cracked/.test(t) && !new RegExp(rid.slice(0, 8)).test(t) && /No returns here/.test(t));
    const OA = await open(); await signIn(OA.page, "ownera@example.com", "?next=/seller/returns"); t = await body(OA.page);
    ok("the shop sees the request with the customer's first name and the photo, not their address or phone", /One diya arrived cracked/.test(t) && /Asha/.test(t) && !/Baner/.test(t) && !/9876543210/.test(t) && (await OA.page.locator('img[alt="Evidence photo 1"]').count()) === 1);
    await OA.page.screenshot({ path: `${SHOTS}/3-seller-returns.png`, fullPage: true });

    /* ---- approve, ship back, receive with a partial refund ---- */
    await OA.page.getByRole("button", { name: "Approve return" }).click(); await OA.page.waitForURL(/msg=Return%20approved/);
    await C.page.goto(`${BASE}/account/returns/${rid}`); t = await body(C.page);
    ok("the customer is told it was approved and sees the ship-back form", /Approved: send it back/.test(t) && (await C.page.locator("input[name=tracking]").count()) === 1 && (await q("select 1 from notifications where user_id = $1 and title like '%approved%'", [asha])).length === 1);
    await C.page.fill("input[name=carrier]", "India Post"); await C.page.fill("input[name=tracking]", "RR123456789IN"); await C.page.getByRole("button", { name: "I sent it" }).click(); await C.page.waitForURL(/msg=Thanks/);
    ok("shipping back records the courier and tracking", /On its way back/.test(await body(C.page)) && /RR123456789IN/.test(await body(C.page)));
    const maxRefund = Number((await q<{ m: string }>("select max_refund_paise::text as m from return_requests where id = $1", [rid]))[0].m);
    const partial = Math.min(10000, Math.floor(maxRefund / 2));
    await OA.page.goto(`${BASE}/seller/returns`); await OA.page.getByText("Parcel received: inspect and refund").click();
    await OA.page.locator("select[name=inspection]").selectOption("damaged"); await OA.page.fill("input[name=refund]", (partial / 100).toFixed(2));
    await OA.page.getByRole("button", { name: "Record inspection and refund" }).click(); await OA.page.waitForURL(/err=/, { timeout: 15000 }).catch(() => {});
    ok("a partial refund without a written reason is refused", /Write a short reason/.test(await body(OA.page)) && (await q("select 1 from order_refunds where return_id = $1", [rid])).length === 0);
    await OA.page.getByText("Parcel received: inspect and refund").click(); await OA.page.locator("select[name=inspection]").selectOption("damaged"); await OA.page.fill("input[name=refund]", (partial / 100).toFixed(2)); await OA.page.fill("input[name=note]", "Cracked in transit, partial refund");
    await OA.page.getByRole("button", { name: "Record inspection and refund" }).click(); await OA.page.waitForURL(/msg=Refund/, { timeout: 15000 });
    ok("the shop records the partial refund", /Refund of ₹/.test(await body(OA.page)) && Number((await q<{ r: string }>("select refunded_paise::text as r from orders where id = $1", [orderA]))[0].r) === partial);
    ok("the order stays delivered, the other seller's order is untouched, and stock was not added back for damaged goods", (await q<{ s: string }>("select status::text as s from orders where id = $1", [orderA]))[0].s === "delivered" && Number((await q<{ r: string }>("select refunded_paise::text as r from orders where id = $1", [orderB]))[0].r) === 0 && Number((await q<{ s: number }>("select stock as s from products where id = $1", [p1]))[0].s) === stockBefore);
    await C.page.goto(`${BASE}/account/returns/${rid}`); t = await body(C.page);
    ok("the customer sees the refund and the history", /Refunded/.test(t) && t.includes("₹" + (partial / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })) && /Received and inspected/.test(t));
    await C.page.screenshot({ path: `${SHOTS}/4-return-refunded.png`, fullPage: true });

    /* ---- the administrator sees it and records the provider's side ---- */
    const A = await open(); await signIn(A.page, "ops@example.com", "?next=/admin/returns"); t = await body(A.page);
    ok("the administrator sees the return and the refund as not yet confirmed by the provider", /Refunded/.test(t) && /Provider not yet confirmed/.test(t) && /Commission reversed/.test(t));
    await A.page.fill("input[aria-label='Provider reference']", "rfnd_test_001"); await A.page.getByRole("button", { name: "Record" }).click(); await A.page.waitForURL(/msg=Refund%20marked/, { timeout: 15000 });
    ok("recording the provider's reference changes the refund's status", /Provider returned the money/.test(await body(A.page)) && /rfnd_test_001/.test(await body(A.page)));
    await A.page.screenshot({ path: `${SHOTS}/5-admin-returns.png`, fullPage: true });
    await A.page.goto(BASE + "/admin"); ok("the executive overview still says the books reconcile", /The books reconcile/.test(await body(A.page)));
    ok("the refund reversed commission, payout and nothing more: the ledger balances", Number((await q<{ d: string }>("select (sum(debit_paise) - sum(credit_paise))::text as d from ledger_entries"))[0].d) === 0);
    ok("no page errors during the run", errors.length === 0, errors.slice(0, 2).join(" | "));
  } finally { await browser.close().catch(() => {}); app.kill("SIGTERM"); await stack.stop(); }
  const bad = results.filter((r) => !r[0]);
  console.log(`\n${results.length - bad.length}/${results.length} passed; screenshots in ${SHOTS}`);
  process.exitCode = bad.length ? 1 : 0;
}
void main().catch((e) => { console.error("FAILED:", e); process.exitCode = 1; });
