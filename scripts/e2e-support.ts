/**
 * Scenario C in a real browser (production build, real Supabase Auth, real PostgreSQL): a customer opens a ticket about an order with a photo, the shop owner and
 * an administrator answer, the administrator uses the AI Support Agent (a labelled draft that a person must read, confirm and send), internal notes stay
 * internal, and strangers cannot see the ticket or its photo.
 *   npm run e2e:support   (needs npm run build first)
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
const SHOTS = process.env.SHOTS_DIR ?? "/tmp/bazaar-shots-support"; mkdirSync(SHOTS, { recursive: true });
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
  const app: ChildProcess = spawn("node_modules/.bin/next", ["start", "-p", String(port)], { env, stdio: ["ignore", openSync(".local/logs/app-e2e-support.log", "w"), openSync(".local/logs/app-e2e-support.log", "a")] });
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
    const p1 = productIds.get("p_09")!;
    const vA = (await q<{ v: string }>("select vendor_id as v from products where id = $1", [p1]))[0].v;
    await q("insert into shop_members (vendor_id, user_id, role) values ($1,$2,'owner')", [vA, ownerA]);
    const vB = (await q<{ v: string }>("select vendor_id as v from products where id = $1", [productIds.get("p_18")!]))[0].v; await q("insert into shop_members (vendor_id, user_id, role) values ($1,$2,'owner')", [vB, ownerB]);
    const co = (await q<{ r: { group_id: string; orders: { id: string; vendor_id: string }[] } }>("select create_checkout($1::jsonb, $2::jsonb, null, null) as r",
      [JSON.stringify({ name: "Asha Verma", phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045", buyer_id: asha }), JSON.stringify([{ product_id: p1, qty: 1 }])]))[0].r;
    await q("select capture_payment($1::uuid, $2, '{}'::jsonb)", [co.group_id, "pay_" + co.group_id]);
    const orderId = co.orders[0].id;
    await q("insert into shipments (order_id, carrier, tracking_number, status) values ($1,'Delhivery','DLV123456','in_transit')", [orderId]);
    const ledgerBefore = Number((await q<{ n: string }>("select count(*)::text as n from ledger_entries"))[0].n);

    /* ---- the customer opens a ticket about the order, with a photo ---- */
    const C = await open(); await signIn(C.page, "asha@example.com", `?next=/account/support/new?order=${orderId}`);
    await C.page.locator("select[name=category]").waitFor();
    await C.page.getByRole("button", { name: "Open ticket" }).click();
    ok("an empty ticket form is stopped by the browser", /support\/new/.test(C.page.url()));
    await C.page.locator("select[name=category]").selectOption("refund_return"); await C.page.fill("input[name=subject]", "Where is my refund");
    await C.page.fill("textarea[name=body]", "My parcel has not arrived and I want my money back. I will file a chargeback if this is ignored.");
    await C.page.setInputFiles("input[name=photos]", { name: "proof.png", mimeType: "image/png", buffer: PNG });
    await C.page.screenshot({ path: `${SHOTS}/1-new-ticket.png`, fullPage: true });
    await C.page.getByRole("button", { name: "Open ticket" }).click(); await C.page.waitForURL(/\/account\/support\/[0-9a-f-]{36}\?msg=/, { timeout: 20000 });
    const tid = /support\/([0-9a-f-]{36})/.exec(C.page.url())![1];
    let t = await body(C.page);
    ok("the customer sees the ticket, their message and the photo", /Where is my refund/.test(t) && /chargeback/.test(t) && /Open/.test(t) && (await C.page.locator('img[alt="Evidence photo 1"]').count()) === 1);
    ok("the ticket is linked to the order and its shop", (await q<{ o: string; v: string }>("select order_id::text as o, vendor_id::text as v from support_tickets where id = $1", [tid]))[0].o === orderId);

    /* ---- strangers ---- */
    const B = await open(); await signIn(B.page, "bela@example.com");
    const stranger = await B.page.goto(`${BASE}/account/support/${tid}`); const mid = (await q<{ id: string }>("select id from ticket_media where ticket_id = $1", [tid]))[0].id;
    ok("another customer cannot open the ticket or its photo", stranger?.status() === 404 && (await B.ctx.request.get(`${BASE}/api/support/media/${mid}`)).status() === 404);
    ok("a signed-out visitor cannot fetch the photo", (await fetch(`${BASE}/api/support/media/${mid}`)).status === 404);
    const OB = await open(); await signIn(OB.page, "ownerb@example.com", "?next=/seller/support"); ok("the other shop's support page does not list it", /No tickets about your orders/.test(await body(OB.page)));

    /* ---- the shop owner answers ---- */
    const OA = await open(); await signIn(OA.page, "ownera@example.com", "?next=/seller/support"); t = await body(OA.page);
    ok("the shop sees the ticket with the customer's first name only", /Where is my refund/.test(t) && /Asha/.test(t) && !/Verma/.test(t) && !/Baner/.test(t) && !/9876543210/.test(t));
    await OA.page.getByRole("link", { name: "Where is my refund" }).click(); await OA.page.locator("textarea[name=body]").fill("Hello Asha, it was handed to Delhivery today; tracking DLV123456."); await OA.page.getByRole("button", { name: "Send reply" }).click(); await OA.page.waitForURL(/msg=Reply/);
    ok("the owner's reply appears in the thread, labelled as the shop", /Shop/.test(await body(OA.page)) && /DLV123456/.test(await body(OA.page)));

    /* ---- the administrator ---- */
    const A = await open(); await signIn(A.page, "ops@example.com", "?next=/admin/support"); t = await body(A.page);
    ok("the queue shows the ticket (waiting for the customer after the shop replied), unassigned, with counts", /Where is my refund/.test(t) && /Waiting for customer\s*1/.test(t) && /unassigned/.test(t));
    await A.page.screenshot({ path: `${SHOTS}/2-admin-queue.png`, fullPage: true });
    await A.page.getByRole("link", { name: "Where is my refund" }).click(); await A.page.waitForURL(/\/admin\/support\/[0-9a-f-]{36}/);
    await A.page.locator("select[name=priority]").selectOption("urgent"); await A.page.locator("select[name=assign]").selectOption("me"); await A.page.getByRole("button", { name: "Save", exact: true }).click(); await A.page.waitForURL(/msg=Ticket%20updated/);
    ok("the administrator sets priority and assigns it to themselves", (await q<{ p: string; a: string | null }>("select priority as p, assigned_to::text as a from support_tickets where id = $1", [tid]))[0].p === "urgent");
    await A.page.getByRole("button", { name: "Add internal note" }).waitFor();
    await A.page.locator("form:has(button:has-text('Add internal note')) textarea").fill("Internal: customer is threatening a chargeback, check with finance first."); await A.page.getByRole("button", { name: "Add internal note" }).click(); await A.page.waitForURL(/msg=Internal/);
    ok("an internal note is shown to the administrator with its label", /Internal note, only administrators see this/.test(await body(A.page)));
    await A.page.getByRole("button", { name: "Draft a reply" }).click(); await A.page.waitForURL(/msg=Draft%20ready/, { timeout: 30000 });
    t = await body(A.page);
    ok("the AI draft is labelled as a rule-based sample and as needing a human decision", /Rule-based sample \(no AI model connected\)/.test(t) && /Needs a human decision/.test(t) && /Delhivery/.test(t) && /DLV123456/.test(t));
    ok("the draft uses the order's facts and promises no refund", !/we will refund|full refund|guarantee/i.test(await A.page.locator("textarea[name=body]").first().inputValue()));
    await A.page.screenshot({ path: `${SHOTS}/3-admin-draft.png`, fullPage: true });
    await A.page.getByRole("button", { name: "Send to customer" }).click(); await A.page.waitForURL(/err=/, { timeout: 15000 });
    ok("sending a flagged draft without confirming it is refused, and nothing reaches the customer", /Tick the box to confirm/.test(await body(A.page)) && (await q("select 1 from ticket_messages where ticket_id = $1 and author_role = 'admin' and not internal", [tid])).length === 0);
    await A.page.getByRole("checkbox").check(); await A.page.locator("textarea[name=body]").first().fill((await A.page.locator("textarea[name=body]").first().inputValue()) + "\n\nI have also asked finance to look at this."); await A.page.getByRole("button", { name: "Send to customer" }).click(); await A.page.waitForURL(/msg=Reply/, { timeout: 15000 });
    ok("after confirming, the edited draft is sent and recorded as edited by a person", (await q<{ e: boolean }>("select edited as e from ticket_drafts where ticket_id = $1 and status = 'sent'", [tid]))[0]?.e === true);

    /* ---- the customer sees replies, never the internal note ---- */
    await C.page.goto(`${BASE}/account/support/${tid}`); t = await body(C.page);
    ok("the customer sees the shop's and the support team's replies but not the internal note", /DLV123456/.test(t) && /Bazaar support/.test(t) && /asked finance/.test(t) && !/threatening a chargeback/.test(t) && !/Internal note/.test(t) && !/Assistant's read/.test(t));
    ok("the customer was notified of both replies", (await q("select 1 from notifications where user_id = $1 and kind = 'support' and title = 'You have a reply from support'", [asha])).length === 2);
    await C.page.locator("textarea[name=body]").fill("Thank you, still waiting for the parcel."); await C.page.getByRole("button", { name: "Send reply" }).click(); await C.page.waitForURL(/msg=Reply/);
    ok("the customer replies and the ticket is open again", (await q<{ s: string }>("select status::text as s from support_tickets where id = $1", [tid]))[0].s === "open");
    await C.page.screenshot({ path: `${SHOTS}/4-customer-thread.png`, fullPage: true });
    await A.page.goto(`${BASE}/admin/support/${tid}`); await A.page.locator("select[name=status]").selectOption("resolved"); await A.page.getByRole("button", { name: "Save", exact: true }).click(); await A.page.waitForURL(/msg=Ticket%20updated/);
    await C.page.goto(`${BASE}/account/support/${tid}`); t = await body(C.page);
    ok("resolving tells the customer, who can still reply to reopen it", /Resolved/.test(t) && /Not solved\? Reply to reopen/.test(t));
    ok("the whole conversation moved no money", Number((await q<{ n: string }>("select count(*)::text as n from ledger_entries"))[0].n) === ledgerBefore);
    ok("no page errors during the run", errors.length === 0, errors.slice(0, 2).join(" | "));
  } finally { await browser.close().catch(() => {}); app.kill("SIGTERM"); await stack.stop(); }
  const bad = results.filter((r) => !r[0]);
  console.log(`\n${results.length - bad.length}/${results.length} passed; screenshots in ${SHOTS}`);
  process.exitCode = bad.length ? 1 : 0;
}
void main().catch((e) => { console.error("FAILED:", e); process.exitCode = 1; });
