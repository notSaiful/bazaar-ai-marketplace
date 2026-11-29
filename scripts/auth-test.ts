/**
 * Real authentication and authorization, end to end, against the real Supabase Auth server (GoTrue) and real PostgreSQL RLS.
 * Every identity here is a real signed JWT from the auth server. npm run auth:test
 */
import type pg from "pg";
import { startAuthStack, type AuthStack } from "./lib/authstack";
import { withUser, type UserClaims } from "../src/lib/db-user";
import { postgresCommerce } from "../src/lib/commerce/postgres";

const results: { name: string; pass: boolean }[] = [];
const check = (name: string, pass: boolean, detail?: string) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
const fails = async (p: Promise<unknown>, re?: RegExp) => { try { await p; return false; } catch (e) { return re ? re.test((e as Error).message) : true; } };
const claimsOf = (jwt: string): UserClaims => JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());

async function main() {
  const s: AuthStack = await startAuthStack();
  const pool: pg.Pool = s.pg.pool, sql = s.pg.sql;
  const H = { "content-type": "application/json", apikey: s.anonKey };
  const post = (path: string, body: object, token?: string) => fetch(`${s.authUrl}${path}`, { method: "POST", headers: { ...H, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const put = (path: string, body: object, token: string) => fetch(`${s.authUrl}${path}`, { method: "PUT", headers: { ...H, authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const login = async (email: string, password: string) => { const r = await post("/token?grant_type=password", { email, password }); return { status: r.status, ...((await r.json()) as { access_token?: string; refresh_token?: string }) }; };
  /** Sign up, read the real verification email, follow its link, then sign in. */
  async function register(email: string, password = "correct-horse-1", data: object = {}) {
    await post("/signup", { email, password, data });
    const mail = await s.mail.waitFor((m) => m.to.includes(email) && /confirm/i.test(m.subject));
    const link = /https?:\/\/[^\s"'<>]+verify[^\s"'<>]+/.exec(mail.body)![0].replace(/&amp;/g, "&");
    await fetch(link, { redirect: "manual" });
    const l = await login(email, password);
    return { email, token: l.access_token!, refresh: l.refresh_token!, claims: claimsOf(l.access_token!), id: claimsOf(l.access_token!).sub };
  }
  const setRole = async (id: string, role: string) => s.admin(`/admin/users/${id}`, { method: "PUT", body: JSON.stringify({ app_metadata: { role } }) });

  const [A, B, C1, C2, ADM] = [await register("seller.a@example.com"), await register("seller.b@example.com"), await register("buyer.one@example.com"), await register("buyer.two@example.com"), await register("admin@example.com")];
  await setRole(ADM.id, "admin");
  const admin = { ...ADM, claims: claimsOf((await login(ADM.email, "correct-horse-1")).access_token!) };
  const as = <T,>(u: { claims: UserClaims }, fn: (c: pg.PoolClient) => Promise<T>) => withUser(pool, u.claims, fn);
  const q1 = async <T,>(u: { claims: UserClaims } | null, text: string, params: unknown[] = []) => (await withUser(pool, u?.claims ?? null, (c) => c.query(text, params))).rows as T[];

  /* ---------- identity basics ---------- */
  check("signing up creates a profile automatically", Number((await sql.query<{ n: number }>("select count(*)::int as n from profiles"))[0].n) === 5);
  check("a new user's JWT has role 'authenticated' and no admin role", A.claims.role === "authenticated" && !A.claims.app_metadata?.role);
  check("login is refused until the email is verified", await (async () => { await post("/signup", { email: "unverified@example.com", password: "correct-horse-1" }); return (await login("unverified@example.com", "correct-horse-1")).status === 400; })());

  /* ---------- privilege escalation attempts ---------- */
  await put("/user", { data: { role: "admin", is_admin: true } }, A.token);
  await put("/user", { app_metadata: { role: "admin" } }, A.token);
  const A2 = claimsOf((await login(A.email, "correct-horse-1")).access_token!);
  const adminView = (await (await s.admin(`/admin/users/${A.id}`)).json()) as { app_metadata?: { role?: string }; user_metadata?: { role?: string } };
  check("a user cannot give themselves a role: user_metadata is writable but app_metadata is not", adminView.user_metadata?.role === "admin" && !adminView.app_metadata?.role && !A2.app_metadata?.role);
  check("authorization ignores user_metadata: app_role() is still 'customer' for that user", (await q1<{ r: string }>({ claims: A2 }, "select app_role() as r"))[0].r === "customer");
  const signupEsc = await post("/signup", { email: "sneaky@example.com", password: "correct-horse-1", data: { role: "admin" }, app_metadata: { role: "admin" } });
  const sneaky = (await (await s.admin("/admin/users?per_page=50")).json()) as { users: { email: string; app_metadata: { role?: string } }[] };
  check("a signup request cannot set app_metadata either", signupEsc.status === 200 && !sneaky.users.find((u) => u.email === "sneaky@example.com")?.app_metadata?.role);
  check("an admin set through the server (service role) does get the admin role", (await q1<{ r: string }>(admin, "select app_role() as r"))[0].r === "admin");

  /* ---------- shops: registration, approval, ownership ---------- */
  const regShop = (u: typeof A, name: string, slug: string) => as(u, (c) => c.query("insert into vendors (owner_id, name, slug) values (auth.uid(), $1, $2) returning id", [name, slug])).then((r) => r.rows[0].id as string);
  const vA = await regShop(A, "Alpha Crafts", "alpha"), vB = await regShop(B, "Beta Wear", "beta");
  check("registering a shop makes the user its owner member", (await q1<{ role: string }>(A, "select role from shop_members where vendor_id = $1", [vA]))[0]?.role === "owner");
  check("a newly registered shop starts as pending", (await sql.query<{ status: string }>("select status from vendors where id = $1", [vA]))[0].status === "pending");
  check("a user cannot register a shop in someone else's name", await fails(as(A, (c) => c.query("insert into vendors (owner_id, name, slug) values ($1, 'Fake', 'fake')", [B.id])), /row-level security/));
  check("a user cannot register an already-approved shop or set their own commission", await fails(as(A, (c) => c.query("insert into vendors (owner_id, name, slug, status) values (auth.uid(), 'Self Approved', 'self-approved', 'active')"))) && await fails(as(A, (c) => c.query("update vendors set commission_bps = 0 where id = $1", [vA]))));
  check("a seller cannot approve their own shop", await fails(as(A, (c) => c.query("update vendors set status = 'active' where id = $1", [vA])), /only be changed by an admin/) && await fails(as(A, (c) => c.query("select set_vendor_status($1, 'active')", [vA])), /admin_only|permission denied/));
  check("a customer cannot approve a shop either", await fails(as(C1, (c) => c.query("select set_vendor_status($1, 'active')", [vA]))));
  check("an unauthenticated caller cannot approve a shop", await fails(withUser(pool, null, (c) => c.query("select set_vendor_status($1, 'active')", [vA]))));
  await as(admin, (c) => c.query("select set_vendor_status($1, 'active', 'documents verified')", [vA]));
  await as(admin, (c) => c.query("select set_vendor_status($1, 'active')", [vB]));
  check("an admin approves a shop and it is audited with the admin's identity", (await sql.query<{ n: number; a: string }>("select count(*)::int as n, max(actor::text) as a from audit_log where action like 'vendor_status:pending->active%' and target = $1", [vA]))[0].a === admin.id);

  /* ---------- seller tenant isolation with real tokens ---------- */
  const newProduct = (u: typeof A, vendor: string, title: string, status: string, price = 49900, stock = 10) => as(u, (c) => c.query("insert into products (vendor_id, title, category, price_paise, mrp_paise, stock, status) values ($1,$2,'home',$3,$3,$4,$5) returning id", [vendor, title, price, stock, status])).then((r) => r.rows[0].id as string);
  const pA = await newProduct(A, vA, "Alpha Lamp", "live"), pADraft = await newProduct(A, vA, "Alpha Secret Draft", "draft"), pB = await newProduct(B, vB, "Beta Kurta", "live", 29900);
  check("an approved seller can publish products in their own shop", !!pA && !!pB);
  check("seller B cannot read seller A's draft", (await q1<{ id: string }>(B, "select id from products where id = $1", [pADraft])).length === 0);
  check("seller B cannot change or delete seller A's product", (await as(B, (c) => c.query("update products set price_paise = 1 where id = $1", [pA]))).rowCount === 0 && (await as(B, (c) => c.query("delete from products where id = $1", [pA]))).rowCount === 0);
  check("seller B cannot publish a product into seller A's shop", await fails(newProduct(B, vA, "Injected", "live"), /row-level security/));
  check("seller B cannot manage seller A's team", await fails(as(B, (c) => c.query("select set_shop_member($1, $2, 'staff')", [vA, C2.id])), /only_the_owner/));
  check("a customer sees only live products of approved shops, not drafts", (await q1<{ id: string }>(C1, "select id from products")).map((r) => r.id).sort().join() === [pA, pB].sort().join());

  /* ---------- team membership ---------- */
  await as(A, (c) => c.query("select set_shop_member($1, $2, 'staff')", [vA, C2.id]));
  check("an owner adds a team member; the member now acts for the shop (sees its drafts)", (await q1<{ id: string }>(C2, "select id from products where id = $1", [pADraft])).length === 1);
  check("the team member does not gain access to another shop", (await q1<{ id: string }>(C2, "select id from products where vendor_id = $1 and status = 'draft'", [vB])).length === 0);
  check("an owner cannot be demoted or removed through the team functions", (await as(A, (c) => c.query("select remove_shop_member($1, $2)", [vA, A.id]))).rowCount === 1 && (await q1<{ r: string }>(A, "select role as r from shop_members where vendor_id = $1 and user_id = $2", [vA, A.id]))[0].r === "owner");
  check("a team member cannot add people or make anyone an owner", await fails(as(C2, (c) => c.query("select set_shop_member($1, $2, 'staff')", [vA, B.id])), /only_the_owner/) && await fails(as(A, (c) => c.query("select set_shop_member($1, $2, 'owner')", [vA, B.id])), /manager_or_staff/));
  await as(A, (c) => c.query("select remove_shop_member($1, $2)", [vA, C2.id]));
  check("removing a member takes their access away immediately", (await q1<{ id: string }>(C2, "select id from products where id = $1", [pADraft])).length === 0);

  /* ---------- customers: orders and financial privacy ---------- */
  const commerce = postgresCommerce(sql);
  const co = await commerce.createCheckout({ buyerId: C1.id, customerName: "Buyer One", phone: "9999999999", address: "1 Road", city: "Pune", pincode: "411001", lines: [{ productId: pA, qty: 2 }, { productId: pB, qty: 1 }] });
  if ("error" in co) throw new Error(co.error);
  await commerce.capturePayment(co.group.id, "pay_auth_1");
  check("a customer sees their own order group and both seller orders", (await q1(C1, "select id from order_groups where id = $1", [co.group.id])).length === 1 && (await q1(C1, "select id from orders where group_id = $1", [co.group.id])).length === 2);
  check("another customer cannot see that order", (await q1(C2, "select id from order_groups")).length === 0 && (await q1(C2, "select id from orders")).length === 0);
  check("a seller who is not the buyer cannot see the order group (buyer address stays private)", (await q1(A, "select id from order_groups")).length === 0 && (await q1(B, "select id from order_groups")).length === 0);
  check("each seller sees only their own suborder", (await q1(A, "select id from orders")).length === 1 && (await q1(B, "select id from orders")).length === 1);
  check("the buyer cannot read commission or payout, directly or through settlements", await fails(as(C1, (c) => c.query("select commission_paise from orders")), /permission denied/) && (await q1(C1, "select 1 from order_settlements")).length === 0 && (await q1(C1, "select 1 from ledger_entries")).length === 0);
  check("a seller reads their own commission (10%) and no other seller's", (await q1<{ c: number }>(A, "select commission_paise::int as c from order_settlements"))[0].c === 9980 && (await q1(A, "select 1 from order_settlements where vendor_id = $1", [vB])).length === 0);
  check("a customer cannot refund an order; only the server can", await fails(as(C1, (c) => c.query("select refund_order($1)", [(co.orders[0]).id])), /permission denied/));
  check("the admin sees every order and group", (await q1(admin, "select id from orders")).length === 2 && (await q1(admin, "select id from order_groups")).length === 1);

  /* ---------- sessions, refresh, suspension, reset, account switching ---------- */
  const l2 = await login(C2.email, "correct-horse-1");
  const r1 = await post("/token?grant_type=refresh_token", { refresh_token: l2.refresh_token });
  const j1 = (await r1.json()) as { access_token?: string; refresh_token?: string };
  const r2 = await post("/token?grant_type=refresh_token", { refresh_token: j1.refresh_token });
  const j2 = (await r2.json()) as { access_token?: string; refresh_token?: string };
  check("a refresh token issues a new session each time (persistent login)", r1.status === 200 && r2.status === 200 && !!j2.access_token && j1.refresh_token !== l2.refresh_token && j2.refresh_token !== j1.refresh_token);
  check("an old refresh token (two rotations back) cannot be replayed", (await post("/token?grant_type=refresh_token", { refresh_token: l2.refresh_token })).status >= 400);
  const l3 = await login(C2.email, "correct-horse-1");
  await s.admin(`/admin/users/${C2.id}`, { method: "PUT", body: JSON.stringify({ ban_duration: "876000h" }) });
  await as(admin, (c) => c.query("select set_profile_status($1, 'suspended')", [C2.id]));
  check("a suspended account cannot sign in or refresh", (await login(C2.email, "correct-horse-1")).status >= 400 && (await post("/token?grant_type=refresh_token", { refresh_token: l3.refresh_token })).status >= 400);
  check("a user cannot reactivate their own profile", await fails(as(C2, (c) => c.query("update profiles set status = 'active' where id = $1", [C2.id])), /permission denied/));
  await s.admin(`/admin/users/${C2.id}`, { method: "PUT", body: JSON.stringify({ ban_duration: "none" }) });
  check("reinstating the account restores sign-in", (await login(C2.email, "correct-horse-1")).status === 200);

  await post("/recover", { email: C1.email });
  const rmail = await s.mail.waitFor((m) => m.to.includes(C1.email) && /reset/i.test(m.subject));
  const rlink = /https?:\/\/[^\s"'<>]+verify[^\s"'<>]+/.exec(rmail.body)![0].replace(/&amp;/g, "&");
  const rv = await fetch(rlink, { redirect: "manual" });
  const rtoken = /access_token=([^&]+)/.exec(rv.headers.get("location") ?? "")?.[1];
  const setpw = rtoken ? await put("/user", { password: "brand-new-pass-2" }, rtoken) : null;
  check("password reset: the emailed link signs the user in and lets them set a new password", !!rtoken && setpw?.status === 200 && (await login(C1.email, "brand-new-pass-2")).status === 200 && (await login(C1.email, "correct-horse-1")).status >= 400);

  const bursts = await Promise.all(Array.from({ length: 60 }, (_, i) => { const u = i % 2 ? A : B; return withUser(pool, u.claims, async (c) => ({ who: i % 2 ? "A" : "B", shops: (await c.query("select * from my_vendor_ids()")).rows.map((r) => r.my_vendor_ids as string) })); }));
  check("account switching under concurrency: 60 interleaved requests on a shared pool never see another user's shop", bursts.every((r) => r.shops.length === 1 && r.shops[0] === (r.who === "A" ? vA : vB)));
  const after = await pool.query("select current_setting('request.jwt.claims', true) as c, current_user as u");
  check("no identity leaks onto the pooled connection after a request", !after.rows[0].c && after.rows[0].u === "postgres");

  /* ---------- session expiry with a short-lived token ---------- */
  const short = await startAuthStack({ jwtExpSeconds: 3 });
  try {
    const hs = { "content-type": "application/json", apikey: short.anonKey };
    await fetch(`${short.authUrl}/signup`, { method: "POST", headers: hs, body: JSON.stringify({ email: "short@example.com", password: "correct-horse-1" }) });
    const m = await short.mail.waitFor((x) => x.to.includes("short@example.com"));
    await fetch(/https?:\/\/[^\s"'<>]+verify[^\s"'<>]+/.exec(m.body)![0].replace(/&amp;/g, "&"), { redirect: "manual" });
    const t = (await (await fetch(`${short.authUrl}/token?grant_type=password`, { method: "POST", headers: hs, body: JSON.stringify({ email: "short@example.com", password: "correct-horse-1" }) })).json()) as { access_token: string; refresh_token: string; expires_in: number };
    const user = (token: string) => fetch(`${short.authUrl}/user`, { headers: { apikey: short.anonKey, authorization: `Bearer ${token}` } });
    const before = (await user(t.access_token)).status;
    await new Promise((r) => setTimeout(r, 4500));
    const expired = (await user(t.access_token)).status;
    const rf = await fetch(`${short.authUrl}/token?grant_type=refresh_token`, { method: "POST", headers: hs, body: JSON.stringify({ refresh_token: t.refresh_token }) });
    const fresh = (await rf.json()) as { access_token?: string };
    check("session expiry: a token works, is rejected after it expires, and the refresh token renews it", t.expires_in === 3 && before === 200 && (expired === 401 || expired === 403) && rf.status === 200 && !!fresh.access_token && (await user(fresh.access_token!)).status === 200, `before=${before} expired=${expired}`);
  } finally { await short.stop(); }

  await s.stop();
  const bad = results.filter((r) => !r.pass);
  console.log(`\n${results.length - bad.length}/${results.length} auth checks passed`);
  process.exitCode = bad.length ? 1 : 0;
}
void main().catch((e) => { console.error("FAILED:", e); process.exitCode = 1; });
