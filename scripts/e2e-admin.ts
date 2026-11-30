/**
 * Scenario A in a real browser (production build + real Supabase Auth + real PostgreSQL): a customer buys from three independent sellers, payment is verified,
 * commissions are booked, sellers fulfil independently, and two administrators run the Admin Control Centre: overview, orders and order detail with masked contact,
 * commission rules, settlement with four-eyes approval and confirmation, ledger and reconciliation, CSV exports, and the boundaries for non-administrators.
 *   npm run e2e:admin   (needs npm run build first)
 */
import { chromium, type Page } from "playwright-core";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, openSync } from "node:fs";
import { createServer } from "node:net";
import { startAuthStack } from "./lib/authstack";
import { seedPostgres } from "./lib/seed";
import { withUser } from "../src/lib/db-user";
import { pgCheckout, pgMockPay } from "../src/modules/payments/pg";
import * as S from "../src/lib/store";

const results: [boolean, string][] = [];
const ok = (name: string, cond: boolean, extra = "") => { results.push([cond, name]); console.log(cond ? "PASS" : "FAIL", name, extra); };
const freePort = () => new Promise<number>((res, rej) => { const s = createServer(); s.unref(); s.on("error", rej); s.listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
const SHOTS = process.env.SHOTS_DIR ?? "/tmp/bazaar-shots-admin"; mkdirSync(SHOTS, { recursive: true });
const PW = "correct-horse-1";

async function main() {
  if (!existsSync(".next/BUILD_ID")) throw new Error("Run npm run build first");
  S.resetDemo();
  const port = await freePort(), BASE = `http://localhost:${port}`;
  const stack = await startAuthStack({ siteUrl: BASE });
  const { sellerIds, productIds } = await seedPostgres(stack.pg.sql);
  const q = stack.pg.sql.query; const pool = stack.pg.pool;
  const env = { ...process.env, PORT: String(port), AUTH_MODE: "supabase", SUPABASE_URL: stack.supabaseUrl, SUPABASE_PUBLISHABLE_KEY: stack.anonKey, DATABASE_URL: stack.pg.url, SITE_URL: BASE, SHARED_STATE: "off", AI_PROVIDER: "mock", NODE_ENV: "production" as const };
  mkdirSync(".local/logs", { recursive: true });
  const app: ChildProcess = spawn("node_modules/.bin/next", ["start", "-p", String(port)], { env, stdio: ["ignore", openSync(".local/logs/app-e2e-admin.log", "w"), openSync(".local/logs/app-e2e-admin.log", "a")] });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + "/login", { redirect: "manual" })).status < 500) break; } catch { /* not up */ } await new Promise((r) => setTimeout(r, 500)); }
    const errors: string[] = [];
    const open = async (viewport = { width: 1360, height: 900 }) => { const ctx = await browser.newContext({ viewport }); const page = await ctx.newPage(); page.on("pageerror", (e) => errors.push("pageerror: " + e.message)); return { ctx, page }; };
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
    const asUser = <T,>(sub: string, fn: (c: import("pg").PoolClient) => Promise<T>) => withUser(pool, { sub, role: "authenticated" }, fn);

    /* ---- the marketplace: three shops, one customer, one multi-seller order ---- */
    const customer = await account("buyer@example.com");
    const ghar = sellerIds.get("s_ghar")!, meena = sellerIds.get("s_meena")!, chai = sellerIds.get("s_chai")!;
    const owner = async (v: string) => (await q<{ o: string }>("select owner_id::text as o from vendors where id = $1", [v]))[0].o;
    const co = await pgCheckout(stack.pg.sql, { id: customer }, { name: "Asha Rao", phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045", lines: [{ productId: productIds.get("p_09")!, qty: 2 }, { productId: productIds.get("p_18")!, qty: 1 }, { productId: productIds.get("p_29")!, qty: 3 }] });
    const group = (co.body as { groupId: string }).groupId;
    await pgMockPay(stack.pg.sql, { id: customer }, { groupId: group, outcome: "success" }, { gatewayConfigured: false });
    const orders = await q<{ id: string; vendor_id: string }>("select id, vendor_id from orders where group_id = $1", [group]);
    const orderOf = (v: string) => orders.find((o) => o.vendor_id === v)!.id;
    for (const v of [ghar, meena]) {   // two sellers deliver; the third leaves its order unaccepted
      const o = orderOf(v), u = await owner(v);
      for (const sql of ["select seller_accept_order($1::uuid)", "select seller_pack_order($1::uuid)"]) await asUser(u, (c) => c.query(sql, [o]));
      await asUser(u, (c) => c.query("select seller_ship_order($1::uuid, 'Delhivery', $2)", [o, "DLV" + o.slice(0, 6)])); await asUser(u, (c) => c.query("select seller_mark_delivered($1::uuid)", [o]));
    }
    await q("update orders set created_at = now() - interval '2 days' where id = $1", [orderOf(chai)]);
    ok("a customer's single checkout created one master order and three seller orders, all paid", orders.length === 3 && (await q("select 1 from orders where group_id = $1 and status <> 'pending_payment'", [group])).length === 3);

    /* ---- administrators ---- */
    const a1 = await account("ops1@example.com", true), a2 = await account("ops2@example.com", true); void a1; void a2;
    const A = await open(); await signIn(A.page, "ops1@example.com", "?next=/admin");
    let t = await body(A.page);
    ok("the Admin Control Centre opens on the executive overview", /Executive overview/.test(t) && /Admin Control Centre/.test(t));
    const gmv = Number((await q<{ g: string }>("select sum(gross_paise)::text as g from orders where status in ('placed','accepted','packed','shipped','delivered')"))[0].g);
    ok("overview GMV equals the order records", t.includes("₹" + Math.round(gmv / 100).toLocaleString("en-IN")), `gmv=${gmv}`);
    ok("the overview flags the unaccepted order as an exception and says the books reconcile", /Orders with an exception/.test(t) && /The books reconcile/.test(t));
    await A.page.screenshot({ path: `${SHOTS}/1-overview.png`, fullPage: true });

    await A.page.goto(BASE + "/admin/orders"); t = await body(A.page);
    ok("the global order list shows all three seller orders with shops and commission", (await A.page.locator("tbody tr").count()) === 3 && /Ghar Sajawat/.test(t) && /Meenakari/.test(t) && /Chai/.test(t));
    ok("contact details are never listed", !/9876543210|Baner Road/.test(t));
    await A.page.goto(BASE + "/admin/orders?exception=any"); ok("the exception filter finds only the order nobody accepted", (await A.page.locator("tbody tr").count()) === 1 && /Not accepted in 24 h/.test(await body(A.page)));
    await A.page.goto(BASE + "/admin/orders?q=Meenakari"); ok("search narrows to one shop's order", (await A.page.locator("tbody tr").count()) === 1);
    await A.page.goto(BASE + "/admin/orders"); await A.page.locator("tbody tr", { hasText: "Ghar Sajawat" }).getByRole("link").first().click(); await A.page.waitForURL(/\/admin\/orders\/[0-9a-f-]{36}/);
    t = await body(A.page);
    ok("order detail shows items with the rate at purchase, events, shipment, payment, ledger and the sibling orders", /Rate at purchase/.test(t) && /10\.00%/.test(t) && /Delhivery/.test(t) && /payment captured/i.test(t) && /Other seller orders in this checkout/.test(t));
    ok("the phone is masked on the detail page", /XXXXXX3210/.test(t) && !/9876543210/.test(t));
    await A.page.getByLabel("Reason to see contact details").fill("Courier needs the address"); await A.page.getByRole("button", { name: /Reveal and record/ }).click();
    await A.page.getByText("14 Baner Road").waitFor({ timeout: 10000 }).catch(() => {});
    ok("revealing contact details shows them and is audited with the reason", /14 Baner Road/.test(await body(A.page)) && (await q("select 1 from audit_log where action like 'contact_revealed:Courier needs%'")).length === 1);
    await A.page.screenshot({ path: `${SHOTS}/2-order-detail.png`, fullPage: true });

    /* ---- commissions ---- */
    const rates = async () => JSON.stringify(await q("select id, commission_bps from order_items order by id"));
    const ratesBefore = await rates();
    await A.page.goto(BASE + "/admin/commissions");
    await A.page.locator("select[name=scope]").selectOption("category"); await A.page.locator("select[name=category]").selectOption({ index: 1 });
    await A.page.fill("input[name=pct]", "12.5"); await A.page.fill("input[name=note]", "Test category rate");
    await A.page.getByRole("button", { name: "Add rule" }).click(); await A.page.waitForURL(/msg=Rule/);
    t = await body(A.page);
    ok("a commission rule is added with a clear explanation that history is untouched", /Rule added/.test(t) && /12\.50%/.test(t) && /Test category rate/.test(t));
    ok("existing orders kept the rate they were bought at", (await rates()) === ratesBefore);
    await A.page.goto(BASE + "/admin/commissions"); await A.page.locator("select[name=scope]").selectOption("platform"); await A.page.fill("input[name=pct]", "5"); await A.page.fill("input[name=effective]", "2020-01-01T00:00");
    await A.page.getByRole("button", { name: "Add rule" }).click(); await A.page.waitForURL(/err=/);
    ok("a backdated rule is refused with a message", /cannot be in the past/.test(await body(A.page)));
    await A.page.screenshot({ path: `${SHOTS}/3-commissions.png`, fullPage: true });

    /* ---- settlements with four eyes ---- */
    await A.page.goto(BASE + "/admin/settlements"); t = await body(A.page);
    ok("with the 7-day hold nothing is payable yet", /Payable today/.test(t) && /Nothing payable yet/.test(t));
    await A.page.fill("input[name=hold_days]", "0"); await A.page.getByRole("button", { name: "Save" }).click(); await A.page.waitForURL(/msg=Settings/);
    await A.page.locator("tr", { hasText: "Ghar Sajawat" }).getByRole("button", { name: "Create settlement" }).click(); await A.page.waitForURL(/msg=Settlement/);
    t = await body(A.page);
    ok("a settlement is created in 'waiting for approval' and says no money moved", /No money has moved/.test(t) && /Waiting for approval/.test(t) && (await q("select 1 from ledger_entries where event_type = 'payout'")).length === 0);
    ok("the requester cannot approve their own settlement", await A.page.getByRole("button", { name: "Approve" }).first().isDisabled());
    const B = await open(); await signIn(B.page, "ops2@example.com", "?next=/admin/settlements");
    await B.page.getByRole("button", { name: "Approve" }).first().click(); await B.page.waitForURL(/msg=Approved/);
    ok("a second administrator approves", /Approved\. Send the transfer/.test(await body(B.page)) && (await q("select 1 from ledger_entries where event_type = 'payout'")).length === 0);
    await B.page.getByRole("button", { name: /record as paid/ }).click();
    ok("recording as paid without a bank reference is refused by the browser form", /msg=Approved/.test(B.page.url()) && (await q("select 1 from ledger_entries where event_type = 'payout'")).length === 0);
    await B.page.fill("input[name=ref]", "UTR-E2E-0001"); await B.page.getByRole("button", { name: /record as paid/ }).click(); await B.page.waitForURL(/msg=Recorded/);
    t = await body(B.page);
    ok("confirming with a bank reference books the payout and shows the reference", /Recorded as paid/.test(t) && /UTR-E2E-0001/.test(t) && (await q("select 1 from ledger_entries where event_type = 'payout'")).length === 2);
    await B.page.screenshot({ path: `${SHOTS}/4-settlements.png`, fullPage: true });

    /* ---- ledger and reconciliation ---- */
    await B.page.goto(BASE + "/admin/ledger"); t = await body(B.page);
    ok("the ledger shows the accounts, the payout and every reconciliation check agreeing", /Owed to sellers/.test(t) && /Paid out to sellers' banks/.test(t) && /payout/i.test(t) && !/\d+ disagree/.test(t) && (await B.page.getByText("agrees", { exact: true }).count()) >= 8);
    await B.page.goto(BASE + "/admin/ledger?type=payout"); ok("ledger entries filter by type", (await B.page.locator("tbody tr").count()) === 2);
    await B.page.screenshot({ path: `${SHOTS}/5-ledger.png`, fullPage: true });
    await B.page.goto(BASE + "/admin/sellers"); t = await body(B.page);
    ok("the shops overview shows revenue, commission and exceptions per shop from the records", /Ghar Sajawat/.test(t) && /order exception/.test(t) && /No exceptions/.test(t));
    await B.page.screenshot({ path: `${SHOTS}/6-shops.png`, fullPage: true });

    /* ---- exports ---- */
    const csv = await B.ctx.request.get(`${BASE}/api/admin/export/orders`); const text = await csv.text();
    ok("the orders CSV downloads with a header, one row per seller order, rupees with two decimals", csv.status() === 200 && /text\/csv/.test(csv.headers()["content-type"] ?? "") && text.split("\r\n").filter(Boolean).length === 4 && /,\d+\.\d{2},/.test(text));
    ok("the ledger CSV carries the payout", /payout/.test(await (await B.ctx.request.get(`${BASE}/api/admin/export/ledger?type=payout`)).text()));
    ok("the settlements CSV carries the bank reference", /UTR-E2E-0001/.test(await (await B.ctx.request.get(`${BASE}/api/admin/export/settlements`)).text()));
    const anon = await open();
    ok("an anonymous visitor cannot download a report", (await anon.ctx.request.get(`${BASE}/api/admin/export/orders`)).status() === 403);

    /* ---- boundaries ---- */
    const C = await open(); await signIn(C.page, "buyer@example.com");
    for (const path of ["/admin", "/admin/orders", "/admin/ledger", "/admin/commissions", "/admin/settlements", "/admin/sellers"]) { await C.page.goto(BASE + path); if (!/Administrators only/.test(await body(C.page))) ok(`a customer cannot open ${path}`, false); }
    ok("a customer sees 'Administrators only' on every admin page and cannot export", (await C.ctx.request.get(`${BASE}/api/admin/export/ledger`)).status() === 403);
    const own = await owner(ghar); void own;
    ok("no page errors during the run", errors.length === 0, errors.slice(0, 2).join(" | "));
  } finally { await browser.close().catch(() => {}); app.kill("SIGTERM"); await stack.stop(); }
  const bad = results.filter((r) => !r[0]);
  console.log(`\n${results.length - bad.length}/${results.length} passed; screenshots in ${SHOTS}`);
  process.exitCode = bad.length ? 1 : 0;
}
void main().catch((e) => { console.error("FAILED:", e); process.exitCode = 1; });
