/**
 * Scenarios E and F in a real browser (production build, real Supabase Auth, real PostgreSQL): the owner invites a manager and a staff member (one-time link, matching verified
 * e-mail, single use), roles limit what each sees, the owner edits shop settings, uses the customer list with notes and tags, and a customer and the shop exchange messages,
 * with blocking and a report that reaches an administrator.
 *   npm run e2e:shopops   (needs npm run build first)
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
const SHOTS = process.env.SHOTS_DIR ?? "/tmp/bazaar-shots-shopops"; mkdirSync(SHOTS, { recursive: true });
const PW = "correct-horse-1";

async function main() {
  if (!existsSync(".next/BUILD_ID")) throw new Error("Run npm run build first");
  S.resetDemo();
  const port = await freePort(), BASE = `http://localhost:${port}`;
  const stack = await startAuthStack({ siteUrl: BASE });
  const { productIds } = await seedPostgres(stack.pg.sql);
  const q = stack.pg.sql.query;
  const env = { ...process.env, PORT: String(port), AUTH_MODE: "supabase", SUPABASE_URL: stack.supabaseUrl, SUPABASE_PUBLISHABLE_KEY: stack.anonKey, DATABASE_URL: stack.pg.url, SITE_URL: BASE, SHARED_STATE: "off", AI_PROVIDER: "mock", NODE_ENV: "production" as const };
  mkdirSync(".local/logs", { recursive: true });
  const app: ChildProcess = spawn("node_modules/.bin/next", ["start", "-p", String(port)], { env, stdio: ["ignore", openSync(".local/logs/app-e2e-shopops.log", "w"), openSync(".local/logs/app-e2e-shopops.log", "a")] });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + "/login", { redirect: "manual" })).status < 500) break; } catch { /* not up */ } await new Promise((r) => setTimeout(r, 500)); }
    const errors: string[] = [];
    const open = async () => { const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } }); const page = await ctx.newPage(); page.on("pageerror", (e) => { errors.push("pageerror: " + e.message.slice(0, 50) + " @ " + page.url()); console.log("PAGEERROR after check #" + results.length + ": " + results[results.length - 1]?.[1] + " @ " + page.url()); }); return { ctx, page }; };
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

    await account("ops@example.com", true); const owner = await account("owner@example.com"); const asha = await account("asha@example.com"); await account("bela@example.com");
    await account("mgr@example.com"); await account("stf@example.com");
    const p1 = productIds.get("p_09")!; const vA = (await q<{ v: string }>("select vendor_id as v from products where id = $1", [p1]))[0].v;
    await q("insert into shop_members (vendor_id, user_id, role) values ($1,$2,'owner')", [vA, owner]);
    for (const n of [1, 2]) { const co = (await q<{ r: { group_id: string } }>("select create_checkout($1::jsonb, $2::jsonb, null, null) as r", [JSON.stringify({ name: "Asha Verma", phone: "9876543210", address: "14 Baner Road", city: "Pune", pincode: "411045", buyer_id: asha }), JSON.stringify([{ product_id: p1, qty: n }])]))[0].r; await q("select capture_payment($1::uuid, $2, '{}'::jsonb)", [co.group_id, "pay_" + co.group_id]); }

    /* ---- E: the owner invites a manager and a staff member ---- */
    const O = await open(); await signIn(O.page, "owner@example.com", "?next=/seller/team"); await O.page.locator("input[name=email]").waitFor();
    const invite = async (email: string, role: string) => { const before = await O.page.locator("input[aria-label='Invitation link']").inputValue().catch(() => ""); await O.page.fill("input[name=email]", email); await O.page.locator("select[name=role]").selectOption(role); await O.page.getByRole("button", { name: "Create invitation" }).click(); await O.page.waitForFunction((old) => { const e = document.querySelector("input[aria-label='Invitation link']") as HTMLInputElement | null; return !!e && e.value !== old && e.value.length > 0; }, before, { timeout: 15000 }); return await O.page.locator("input[aria-label='Invitation link']").inputValue(); };
    await O.page.waitForFunction(() => { const e = document.querySelector("input[name=email]"); return !!e && Object.keys(e).some((k) => k.startsWith("__react")); });
    const mgrLink = await invite("mgr@example.com", "manager");
    ok("the owner gets a one-time invitation link and a warning that it is shown only once", /\/team\/accept\?token=[0-9a-f]{64}/.test(mgrLink) && /shown only once/.test(await body(O.page)));
    await O.page.screenshot({ path: `${SHOTS}/1-team-invite.png`, fullPage: true });
    const stfLink = await invite("stf@example.com", "staff");
    ok("only a hash of the token is stored", (await q<{ n: string }>("select count(*)::text as n from shop_invitations where token_hash = $1", [mgrLink.split("token=")[1]]))[0].n === "0");
    await O.page.reload(); let t = await body(O.page);
    ok("the owner sees both invitations waiting, and the permission table", /mgr@example.com/.test(t) && /stf@example.com/.test(t) && /What each role can do/.test(t) && !/shown only once/.test(t));

    /* ---- the wrong account and the right accounts ---- */
    const W = await open(); await signIn(W.page, "bela@example.com", "?next=" + encodeURIComponent(new URL(mgrLink).pathname + new URL(mgrLink).search)); await W.page.goto(mgrLink); t = await body(W.page);
    ok("a person signed in with a different e-mail sees the shop but cannot accept", /Ghar Sajawat|invited to join/.test(t) && /different e-mail address/.test(t) && (await W.page.getByRole("button", { name: /Accept/ }).count()) === 0 && !/mgr@example.com/.test(t));
    const M = await open(); await signIn(M.page, "mgr@example.com"); await M.page.goto(mgrLink);
    ok("the invited manager sees the invitation and accepts", /as manager/.test(await body(M.page)));
    await M.page.getByRole("button", { name: /Accept and join/ }).click(); await M.page.waitForURL(/\/seller/, { timeout: 15000 });
    ok("they become a manager of that shop", (await q<{ role: string }>("select role from shop_members where vendor_id = $1 and user_id = (select id from auth.users where email = 'mgr@example.com')", [vA]))[0].role === "manager");
    await M.page.goto(mgrLink); ok("the same link cannot be used again", /already been used/.test(await body(M.page)));
    await M.page.goto(`${BASE}/seller/customers`); t = await body(M.page);
    ok("a manager can see customers (first name and city only)", /Asha/.test(t) && /Pune/.test(t) && !/Verma|9876543210|Baner/.test(t));
    await M.page.goto(`${BASE}/seller/team`); t = await body(M.page);
    ok("a manager sees the team but not the invite form or the invitations", /ghar|Members/i.test(t) && (await M.page.locator("input[name=email]").count()) === 0 && !/stf@example.com.*expires/.test(t));
    const S = await open(); await signIn(S.page, "stf@example.com"); await S.page.goto(stfLink); await S.page.getByRole("button", { name: /Accept and join/ }).click(); await S.page.waitForURL(/\/seller/, { timeout: 15000 });
    await S.page.goto(`${BASE}/seller/customers`); t = await body(S.page);
    ok("least privilege: staff cannot open the customer list", /Owners and managers see customers/.test(t) && !/Asha/.test(t));
    await S.page.goto(`${BASE}/seller/settings`); ok("staff see settings read-only", (await S.page.locator("input[name=name]").isDisabled()) && (await S.page.getByRole("button", { name: "Save settings" }).count()) === 0);
    await S.page.goto(`${BASE}/seller/messages`); t = await body(S.page); ok("staff can read the message inbox", /Messages/.test(t));
    const stfId = (await q<{ id: string }>("select id from auth.users where email = 'stf@example.com'"))[0].id;

    /* ---- role change and removal take effect at once ---- */
    await O.page.goto(`${BASE}/seller/team`);
    await O.page.locator("li", { hasText: "stf@example.com" }).locator("select").selectOption("manager"); await O.page.locator("li", { hasText: "stf@example.com" }).getByRole("button", { name: "Change role" }).click(); await O.page.waitForURL(/msg=Role/);
    await S.page.goto(`${BASE}/seller/customers`); ok("after promotion to manager the same person sees customers", /Asha/.test(await body(S.page)));
    await O.page.locator("li", { hasText: "stf@example.com" }).getByRole("button", { name: "Remove" }).click(); await O.page.waitForURL(/msg=Team%20member%20removed/);
    await S.page.goto(`${BASE}/seller/customers`);
    ok("after removal they lose access at once", !/Asha/.test(await body(S.page)) && /onboarding|Open your shop|Sell on Bazaar|shop/i.test(S.page.url() + (await body(S.page))) && (await q("select 1 from shop_members where user_id = $1", [stfId])).length === 0);
    await O.page.screenshot({ path: `${SHOTS}/2-team.png`, fullPage: true });
    const teamText = await body(O.page);
    ok("the team history records the invitations, acceptances, role change and removal", ["invited", "accepted", "role changed", "removed"].every((k) => new RegExp(k).test(teamText)));

    /* ---- settings ---- */
    await O.page.goto(`${BASE}/seller/settings`); await O.page.locator("input[name=support_phone]").waitFor();
    await O.page.waitForFunction(() => { const e = document.querySelector("input[name=support_phone]"); return !!e && Object.keys(e).some((k) => k.startsWith("__react")); });
    await O.page.fill("input[name=name]", "A"); await O.page.fill("input[name=support_phone]", "12345"); await O.page.getByRole("button", { name: "Save settings" }).click();
    await O.page.getByText("Enter a 10-digit Indian mobile number.").waitFor({ timeout: 10000 }).catch(() => {});
    t = await body(O.page); ok("invalid settings are explained field by field and nothing is saved", /10-digit Indian mobile number/.test(t) && /Shop name must be 2 to 60 characters/.test(t) && (await q<{ n: string }>("select name as n from vendors where id = $1", [vA]))[0].n === "Ghar Sajawat");
    await O.page.fill("input[name=name]", "Ghar Sajawat"); await O.page.fill("input[name=support_phone]", "98765 43210"); await O.page.fill("input[name=handling_days]", "3"); await O.page.fill("textarea[name=description]", "A family workshop making brass lamps since 1982."); await O.page.getByRole("button", { name: "Save settings" }).click(); await O.page.waitForURL(/msg=Settings/);
    ok("valid settings are saved", /Settings saved/.test(await body(O.page)) && (await q<{ p: string }>("select support_phone as p from shop_settings where vendor_id = $1", [vA]))[0].p === "9876543210");
    const store = await (await O.ctx.request.get(`${BASE}/store/${vA}`)).text();
    ok("the public shop page shows the description but not the private contact details", /family workshop making brass lamps/.test(store) && !/9876543210/.test(store));
    await M.page.goto(`${BASE}/seller/settings`); ok("a manager sees settings read-only", await M.page.locator("input[name=name]").isDisabled());

    /* ---- F: customers (CRM) ---- */
    await O.page.goto(`${BASE}/seller/customers`); t = await body(O.page);
    ok("the owner sees Asha as a repeat customer with orders and totals", /Asha/.test(t) && /repeat/.test(t) && /\b2\b/.test(t));
    await O.page.screenshot({ path: `${SHOTS}/3-customers.png`, fullPage: true });
    await O.page.getByRole("link", { name: "Asha" }).click(); await O.page.locator("textarea[name=note]").waitFor();
    await O.page.fill("textarea[name=note]", "Prefers WhatsApp. Buys gifts."); await O.page.fill("input[name=tags]", "Gift, VIP"); await O.page.getByRole("button", { name: "Save", exact: true }).click(); await O.page.waitForURL(/msg=Saved/);
    ok("a note and tags are saved on the customer", (await O.page.locator("textarea[name=note]").inputValue()) === "Prefers WhatsApp. Buys gifts." && (await q<{ t: string[] }>("select tags as t from shop_customer_notes", []))[0].t.join() === "gift,vip");
    await O.page.goto(`${BASE}/seller/customers?q=vip`); ok("customers can be found by tag", /Asha/.test(await body(O.page)) && /vip/.test(await body(O.page)));
    await O.page.goto(`${BASE}/seller/customers?segment=lapsed`); ok("the lapsed segment is empty for someone who just bought", /No customers here/.test(await body(O.page)));
    await O.page.goto(`${BASE}/seller/customers/${(await q<{ id: string }>("select id from auth.users where email = 'bela@example.com'"))[0].id}`);
    ok("someone who never bought here is not found", /could not be found|404|not found/i.test(await body(O.page)));

    /* ---- messaging ---- */
    const C = await open(); await signIn(C.page, "asha@example.com"); await C.page.goto(`${BASE}/store/${vA}`);
    ok("a customer sees Message the shop on a real shop page", (await C.page.getByRole("link", { name: "Message the shop" }).count()) === 1);
    await C.page.getByRole("link", { name: "Message the shop" }).click(); await C.page.locator("input[name=subject]").waitFor();
    await C.page.fill("input[name=subject]", "Can the lamp be engraved?"); await C.page.fill("textarea[name=body]", "Hello, can you engrave a name on the brass lamp?"); await C.page.getByRole("button", { name: "Send message" }).click(); await C.page.waitForURL(/\/account\/messages\/[0-9a-f-]{36}\?msg=/, { timeout: 15000 });
    const cid = /messages\/([0-9a-f-]{36})/.exec(C.page.url())![1];
    ok("the customer sees their message in the conversation", /engrave a name/.test(await body(C.page)));
    await O.page.goto(`${BASE}/seller/messages`); t = await body(O.page);
    ok("the owner sees the conversation with an unread badge and the customer's first name", /Can the lamp be engraved/.test(t) && /1 new/.test(t) && /Asha/.test(t) && !/Verma/.test(t));
    await O.page.getByRole("link", { name: "Can the lamp be engraved?" }).click(); await O.page.locator("textarea[name=body]").fill("Yes, we can engrave up to 12 letters at no extra cost."); await O.page.getByRole("button", { name: "Send message" }).click(); await O.page.waitForURL(/msg=Message/);
    await O.page.goto(`${BASE}/seller/messages`); ok("opening it cleared the unread badge", !/1 new/.test(await body(O.page)));
    await C.page.goto(`${BASE}/account/messages`); t = await body(C.page); ok("the customer sees the shop's reply as unread", /1 new/.test(t));
    await C.page.getByRole("link", { name: "Can the lamp be engraved?" }).click(); ok("the reply is in the thread", /engrave up to 12 letters/.test(await body(C.page)));
    await C.page.screenshot({ path: `${SHOTS}/4-conversation.png`, fullPage: true });
    const B2 = await open(); await signIn(B2.page, "bela@example.com"); const strangerRes = await B2.page.goto(`${BASE}/account/messages/${cid}`);
    ok("another customer cannot open the conversation", strangerRes?.status() === 404);
    await O.page.goto(`${BASE}/seller/messages/${cid}`); await O.page.fill("input[name=reason]", "Testing"); await O.page.getByRole("button", { name: "Block this customer from messaging" }).click(); await O.page.waitForURL(/msg=This%20customer/);
    await C.page.goto(`${BASE}/account/messages/${cid}`); t = await body(C.page);
    ok("a blocked customer can read the conversation but cannot reply", /Replies are turned off/.test(t) && (await C.page.locator("textarea[name=body]").count()) === 0);
    await O.page.goto(`${BASE}/seller/messages/${cid}`); await O.page.getByRole("button", { name: "Allow this customer to message again" }).click(); await O.page.waitForURL(/msg=This%20customer/);
    await C.page.goto(`${BASE}/account/messages/${cid}`); ok("after unblocking the customer can reply again", (await C.page.locator("textarea[name=body]").count()) === 1);
    await C.page.getByText("Report this conversation").click(); await C.page.fill("input[aria-label='Reason for the report']", "The shop asked me to pay outside Bazaar."); await C.page.getByRole("button", { name: "Send report to Bazaar" }).click(); await C.page.waitForURL(/msg=Thank/);
    const A = await open(); await signIn(A.page, "ops@example.com", "?next=/admin/support"); t = await body(A.page);
    ok("the report is a high-priority support ticket for the administrator", /Reported conversation/.test(t) && /high/.test(t));
    await A.page.getByRole("link", { name: /Reported conversation/ }).click(); await A.page.getByRole("link", { name: "Read the reported conversation" }).click(); await A.page.waitForURL(/\/admin\/messages\//);
    await A.page.getByText("engrave up to 12 letters").first().waitFor({ timeout: 20000 }).catch(() => {});
    const adminConv = await body(A.page); ok("the administrator can read the reported conversation but cannot post in it", /engrave up to 12 letters/.test(adminConv) && (await A.page.locator("textarea").count()) === 0, adminConv.slice(0, 300) + " @ " + A.page.url());
    await A.page.screenshot({ path: `${SHOTS}/5-admin-reported.png`, fullPage: true });
    await O.page.goto(`${BASE}/seller/messages/${cid}`); ok("the shop does not see the report or who made it", !/pay outside Bazaar/.test(await body(O.page)));
    ok("none of this moved money", Number((await q<{ d: string }>("select (sum(debit_paise) - sum(credit_paise))::text as d from ledger_entries"))[0].d) === 0);
    ok("no page errors during the run", errors.length === 0, errors.slice(0, 2).join(" | "));
  } finally { await browser.close().catch(() => {}); app.kill("SIGTERM"); await stack.stop(); }
  const bad = results.filter((r) => !r[0]);
  console.log(`\n${results.length - bad.length}/${results.length} passed; screenshots in ${SHOTS}`);
  process.exitCode = bad.length ? 1 : 0;
}
void main().catch((e) => { console.error("FAILED:", e); process.exitCode = 1; });
