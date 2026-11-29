/**
 * Seller Growth Studio on a real PostgreSQL 17: campaign -> grounded AI strategy -> funnel -> visitors -> real checkout through the
 * funnel -> payment -> refund, with the attribution report compared to the actual order rows. Also: seller isolation (RLS), consent,
 * honest-status rules, and the copilot's answers checked against the same numbers.   npm run growth:test
 */
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { startLocalPostgres, type LocalPg } from "./lib/localpg";
import { postgresCommerce } from "../src/lib/commerce/postgres";
import { limitsFromEnv } from "../src/lib/ai/budget";
import { formatINR } from "../src/lib/money";
import type { AiProvider } from "../src/lib/ai/providers";
import type { Env } from "../src/lib/ai/structured";
import * as G from "../src/modules/growth/repo";
import { generateCampaign, groundingWarnings } from "../src/modules/growth/generate";
import { askMarketingCopilot } from "../src/modules/growth/copilot";

const results: { name: string; pass: boolean; detail?: string }[] = [];
const check = (name: string, pass: boolean, detail?: string) => { results.push({ name, pass, detail }); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
const rejects = async (p: Promise<unknown>, re: RegExp) => { try { await p; return false; } catch (e) { return re.test((e as Error).message); } };
const noModel: Env = { limits: limitsFromEnv({}), ollamaUp: async () => false, providerPref: "auto" };

async function main() {
  const t0 = Date.now();
  const db: LocalPg = await startLocalPostgres({ maxConnections: 20 });
  console.log(`real PostgreSQL ready in ${Date.now() - t0} ms\n`);
  const sql = db.sql, q = sql.query;
  const commerce = postgresCommerce(sql);

  /** Runs one probe as an API role with JWT claims, in a transaction that is always rolled back. */
  async function as<T>(role: "anon" | "authenticated", claims: object | null, fn: (c: pg.PoolClient) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
    const c = await db.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('request.jwt.claims', $1, true)", [claims ? JSON.stringify(claims) : ""]);
      await c.query(`set local role ${role}`);
      return { ok: true, value: await fn(c) };
    } catch (e) { return { ok: false, error: (e as Error).message }; }
    finally { await c.query("rollback").catch(() => {}); c.release(); }
  }
  const count = async (role: "anon" | "authenticated", claims: object | null, table: string) => {
    const r = await as(role, claims, async (c) => Number((await c.query(`select count(*)::int as n from ${table}`)).rows[0].n));
    return r.ok ? r.value : -1;
  };

  /* ---------- seed: two shops, an admin, a customer ---------- */
  const user = async (email: string, role?: string) => { const id = randomUUID(); await q("insert into auth.users (id, aud, role, email, raw_app_meta_data) values ($1,'authenticated','authenticated',$2,$3::jsonb)", [id, email, JSON.stringify(role ? { role } : {})]); return id; };
  const [ownerA, ownerB, adminId, customer] = [await user("a@t.test"), await user("b@t.test"), await user("admin@t.test", "admin"), await user("buyer@t.test")];
  const vendor = async (owner: string, name: string, slug: string) => { const id = randomUUID(); await q("insert into vendors (id, owner_id, name, slug, status, commission_bps, city) values ($1,$2,$3,$4,'active',1000,'Jaipur')", [id, owner, name, slug]); return id; };
  const [vA, vB] = [await vendor(ownerA, "Alpha Crafts", "alpha"), await vendor(ownerB, "Beta Wear", "beta")];
  const product = async (v: string, title: string, price: number, stock: number) => { const id = randomUUID(); await q("insert into products (id, vendor_id, title, category, price_paise, mrp_paise, stock, status) values ($1,$2,$3,'home',$4,$4,$5,'live')", [id, v, title, price, stock]); return id; };
  const [pA1, pA2, pB1] = [await product(vA, "Brass Diya Set", 49900, 20), await product(vA, "Carved Lamp", 99900, 3), await product(vB, "Cotton Kurta", 29900, 10)];
  const claimsOf = (sub: string, role?: string) => ({ sub, role: "authenticated", ...(role ? { app_metadata: { role } } : {}) });
  const A = claimsOf(ownerA), B = claimsOf(ownerB), ADMIN = claimsOf(adminId, "admin"), BUYER = claimsOf(customer);

  /* ---------- 1. campaigns: ownership of products ---------- */
  const cA = await G.createCampaign(sql, vA, { name: "Diwali Lights", objective: "sales", channel: "instagram", budgetPaise: 500000, productIds: [pA1, pA2] });
  check("a seller creates a campaign with their own products", !!cA);
  check("a campaign cannot include another seller's product", await rejects(G.createCampaign(sql, vA, { name: "Steal", objective: "sales", productIds: [pB1] }), /belong to your shop/));
  check("input is validated (a campaign needs at least one product)", await rejects(G.createCampaign(sql, vA, { name: "Empty", objective: "sales", productIds: [] }), /too_small|at least|Too small/i));
  const cB = await G.createCampaign(sql, vB, { name: "Kurta Launch", objective: "launch", productIds: [pB1] });

  /* ---------- 2. grounded AI generation ---------- */
  const g1 = await generateCampaign(sql, vA, cA, { env: noModel });
  check("with no model the strategy is a deterministic sample and is labelled mocked", g1.ok && g1.meta.mocked === true && g1.meta.provider === "mock");
  const afterGen = await G.getCampaign(sql, vA, cA);
  check("the strategy and its AI metadata are stored", !!afterGen.campaign.strategy.positioning && (afterGen.campaign.ai_meta as { mocked?: boolean }).mocked === true && (afterGen.campaign.ai_meta as { promptVersion?: number }).promptVersion === 1);
  check("captions, hashtags, scripts and storyboards were created as drafts", ["caption", "hashtags", "script", "reel_storyboard"].every((k) => afterGen.assets.some((a) => a.kind === k)) && afterGen.assets.every((a) => a.status === "draft"));
  check("the grounded sample makes no claim that needs a warning", g1.ok && (g1.warnings ?? []).length === 0);
  const storyboard = afterGen.assets.find((a) => a.kind === "reel_storyboard")!.body as { note: string; totalSeconds: number };
  check("a storyboard says it is not a finished video", /not a finished video/i.test(storyboard.note) && storyboard.totalSeconds > 0);

  const liar: AiProvider = { id: "ollama", paid: false, model: "fake-liar", async generate() {
    const base = (await import("../src/modules/growth/generate")).sampleStrategy("Diwali Lights", "sales", [{ title: "Brass Diya Set", pricePaise: 49900, stock: 20, unitsSold30d: 0 }]);
    base.captions = ["Only ₹1 today! 50% off sale on the Brass Diya Set", "Brass Diya Set at ₹499"];
    base.landingSections[0].body = "Free shipping on everything";
    base.positioning = "Brass diyas for just 5 rupees, the lowest price in India";
    return { text: JSON.stringify(base), inputTokens: 1, outputTokens: 1, model: "fake-liar" };
  } };
  const g2 = await generateCampaign(sql, vA, cA, { provider: liar, env: noModel });
  const flagged = (await G.getCampaign(sql, vA, cA)).assets.filter((a) => a.kind === "caption");
  check("an invented price and a discount claim are flagged on the asset", g2.ok && flagged[0].warnings.some((w) => /₹1 /.test(w)) && flagged[0].warnings.some((w) => /discount|sale|free delivery/i.test(w)));
  check("a catalogue price is not flagged", flagged[1].warnings.length === 0);
  check("an invented 'free shipping' claim in the landing page is reported", (g2.warnings ?? []).some((w) => /free delivery|discount/i.test(w)));
  check("an invented price in the positioning text (not only captions) is reported", (g2.warnings ?? []).some((w) => /₹5 /.test(w)));
  check("regenerating replaces the draft assets instead of piling up", (await G.getCampaign(sql, vA, cA)).assets.filter((a) => a.kind === "hashtags").length === 1);
  check("grounding helper: catalogue price ok, other price and percent-off flagged", groundingWarnings("₹499 only", [49900]).length === 0 && groundingWarnings("₹100 only", [49900]).length === 1 && groundingWarnings("50% off today", [49900]).length === 1);
  check("grounding helper: amounts written after the currency are checked too (799 INR, 5 rupees, 250/-)", groundingWarnings("priced at 499 INR", [49900]).length === 0 && groundingWarnings("priced at 799 INR", [49900]).length === 1 && groundingWarnings("just 5 rupees", [49900]).length === 1 && groundingWarnings("only 250/-", [49900]).length === 1 && groundingWarnings("27 left, 4 colours", [49900]).length === 0);
  await generateCampaign(sql, vA, cA, { env: noModel });
  await generateCampaign(sql, vB, cB, { env: noModel });
  check("a seller cannot generate for another seller's campaign", await rejects(generateCampaign(sql, vB, cA, { env: noModel }), /not found/i));

  /* ---------- 3. funnel page ---------- */
  const f = await G.createFunnel(sql, vA, cA);
  check("a landing page is created from the strategy, with a product section", !!f.slug);
  check("an unpublished page is not public", (await G.getPublishedFunnel(sql, f.slug)) === null);
  await G.publishFunnel(sql, vA, cA);
  const pub = await G.getPublishedFunnel(sql, f.slug);
  check("after publishing the page is public and lists only the campaign's own products", !!pub && pub.products.length === 2 && pub.products.every((p) => ([pA1, pA2] as string[]).includes(p.id)) && pub.sections.some((s) => s.type === "products"));
  check("publishing activates the campaign", (await G.getCampaign(sql, vA, cA)).campaign.status === "active");
  const fB = await G.createFunnel(sql, vB, cB); // stays a draft
  check("anonymous visitors can read published pages but not drafts", (await as("anon", null, async (c) => (await c.query("select slug from funnel_pages")).rows.map((r) => r.slug))).ok && JSON.stringify((await as("anon", null, async (c) => (await c.query("select slug from funnel_pages")).rows.map((r) => r.slug)) as { value: string[] }).value) === JSON.stringify([f.slug]));
  check("another seller cannot see a draft page", (await count("authenticated", A, "funnel_pages where slug = '" + fB.slug + "'")) === 0 && (await count("authenticated", B, "funnel_pages where slug = '" + fB.slug + "'")) === 1);

  /* ---------- 4. visitors and events ---------- */
  const visitor = (i: number) => `visitor-${String(i).padStart(4, "0")}`;
  for (let i = 0; i < 40; i++) await G.recordEvent(sql, f.id, visitor(i), "visit", null, { utm_source: "instagram", utm_campaign: "diwali", evil: "x" } as Record<string, string>);
  for (let i = 0; i < 25; i++) await G.recordEvent(sql, f.id, visitor(i), "product_view", pA1);
  for (let i = 0; i < 10; i++) await G.recordEvent(sql, f.id, visitor(i), "add_to_cart", pA1);
  const utm = (await q<{ utm: Record<string, string> }>("select utm from funnel_events where campaign_id = $1 and event = 'visit' order by id limit 1", [cA]))[0].utm;
  check("only standard UTM keys are stored; arbitrary browser fields are dropped", utm.utm_source === "instagram" && utm.utm_campaign === "diwali" && !("evil" in utm), JSON.stringify(utm));
  check("a browser cannot record a purchase event", await rejects(q("select record_funnel_event($1::uuid, 'visitor-9999', 'purchase')", [f.id]), /recorded_by_the_database/));
  check("events are refused for an unpublished page", await rejects(G.recordEvent(sql, fB.id, "visitor-0001", "visit"), /funnel_not_published/));
  check("a browser role cannot write events directly", !(await as("anon", null, (c) => c.query("insert into funnel_events (funnel_id, campaign_id, visitor, event) values ($1,$2,'visitor-hack0','visit')", [f.id, cA]))).ok);

  /* ---------- 5. real checkout through the funnel, payment, refund, attribution ---------- */
  const buyerInfo = { name: "Asha", phone: "9999999999", address: "12 MG Road", city: "Pune", pincode: "411001", source: "web" };
  check("a funnel cannot sell another seller's product", (await G.funnelCheckout(sql, { funnelId: f.id, visitor: visitor(0), buyer: buyerInfo, lines: [{ productId: pB1, qty: 1 }] })).ok === false);
  const c1 = await G.funnelCheckout(sql, { funnelId: f.id, visitor: visitor(1), buyer: buyerInfo, lines: [{ productId: pA1, qty: 2 }], utm: { utm_source: "instagram" } });
  check("a funnel checkout creates a real order group for the right total", c1.ok && c1.total === 99800, c1.ok ? undefined : c1.error);
  const stockA1 = Number((await q<{ stock: number }>("select stock from products where id=$1", [pA1]))[0].stock);
  check("stock was reserved by the real checkout", stockA1 === 18);
  const r0 = await G.campaignReport(sql, vA, cA);
  check("before payment: a checkout is started but there is no order or revenue", r0.measured.checkouts_started === 1 && r0.measured.orders === 0 && r0.measured.revenue_paise === 0);
  if (!c1.ok) throw new Error("checkout failed");
  await commerce.capturePayment(c1.groupId, "pay_growth_1");
  await commerce.capturePayment(c1.groupId, "pay_growth_1"); // duplicate webhook
  const r1 = await G.campaignReport(sql, vA, cA);
  const dbRev = Number((await q<{ s: number }>("select coalesce(sum(o.gross_paise),0)::float8 as s from orders o join order_groups g on g.id=o.group_id where g.campaign_id=$1 and g.status='paid'", [cA]))[0].s);
  check("after payment: one order, revenue equals the real order rows", r1.measured.orders === 1 && r1.measured.revenue_paise === 99800 && dbRev === 99800);
  check("platform commission matches the order's commission snapshot (10%)", r1.measured.platform_commission_paise === 9980);
  check("the database recorded exactly one purchase event, even after a duplicate webhook", Number((await q<{ n: number }>("select count(*)::int as n from funnel_events where campaign_id=$1 and event='purchase'", [cA]))[0].n) === 1);
  const c2 = await G.funnelCheckout(sql, { funnelId: f.id, visitor: visitor(2), buyer: buyerInfo, lines: [{ productId: pA2, qty: 1 }] });
  if (!c2.ok) throw new Error("checkout 2 failed");
  await commerce.capturePayment(c2.groupId, "pay_growth_2");
  const unpaid = await G.funnelCheckout(sql, { funnelId: f.id, visitor: visitor(3), buyer: buyerInfo, lines: [{ productId: pA1, qty: 1 }] });
  if (unpaid.ok) await commerce.failPayment(unpaid.groupId);
  const r2 = await G.campaignReport(sql, vA, cA);
  check("two paid orders: revenue ₹1,997.00; the failed checkout is not counted as an order", r2.measured.orders === 2 && r2.measured.revenue_paise === 199700 && r2.measured.checkouts_started === 3);
  const o2 = (await q<{ id: string }>("select o.id from orders o where o.group_id=$1", [c2.groupId]))[0].id;
  await commerce.refundOrder(o2, "admin");
  const r3 = await G.campaignReport(sql, vA, cA);
  check("a refund reduces net revenue (₹1,997.00 gross, ₹998.00 net) and nothing is hidden", r3.measured.revenue_paise === 199700 && r3.measured.refunded_paise === 99900 && r3.measured.net_revenue_paise === 99800);
  check("visitor-to-order rate is orders divided by visitors (2/40 = 5.0%)", r3.measured.visitor_to_order_rate === 0.05 && r3.measured.visitors === 40);
  check("what cannot be measured is listed as unavailable, and spend is null until the seller enters it", r3.unavailable.includes("impressions") && r3.unavailable.includes("ad_platform_spend") && r3.seller_reported.ad_spend_paise === null && r3.seller_reported.roas === null);
  const idemA = await G.funnelCheckout(sql, { funnelId: f.id, visitor: visitor(4), buyer: buyerInfo, lines: [{ productId: pA1, qty: 1 }], idempotencyKey: "growth-idem-1" });
  const idemB = await G.funnelCheckout(sql, { funnelId: f.id, visitor: visitor(4), buyer: buyerInfo, lines: [{ productId: pA1, qty: 1 }], idempotencyKey: "growth-idem-1" });
  check("a retried funnel checkout (same idempotency key) is one order, one checkout event", idemA.ok && idemB.ok && idemA.groupId === idemB.groupId && Number((await q<{ n: number }>("select count(*)::int as n from funnel_events where order_group_id=$1", [idemA.ok ? idemA.groupId : null]))[0].n) === 1);
  // marketing bookkeeping must never block a payment
  const plain = await commerce.createCheckout({ customerName: "N", phone: "1", address: "1 Rd", city: "Pune", pincode: "411001", lines: [{ productId: pA1, qty: 1 }] });
  if ("error" in plain) throw new Error(plain.error);
  await q("update order_groups set campaign_id = $2 where id = $1", [plain.group.id, cB]); // tagged with a campaign but no funnel attribution (other seller's campaign, so seller A's numbers stay exact)
  check("a payment still succeeds when a campaign tag has no funnel reference (bookkeeping never blocks money)", !("error" in (await commerce.capturePayment(plain.group.id, "pay_growth_plain"))));

  /* ---------- 6. isolation (RLS) ---------- */
  check("seller B sees only their own campaign, not A's", (await count("authenticated", B, "campaigns")) === 1 && (await count("authenticated", A, "campaigns")) === 1);
  check("seller B cannot read A's assets or events", (await count("authenticated", B, `campaign_assets where campaign_id = '${cA}'`)) === 0 && (await count("authenticated", B, `funnel_events where campaign_id = '${cA}'`)) === 0);
  check("seller A can read their own assets and events", (await count("authenticated", A, `campaign_assets where campaign_id = '${cA}'`)) > 0 && (await count("authenticated", A, `funnel_events where campaign_id = '${cA}'`)) > 40);
  check("seller B cannot call A's campaign report", !(await as("authenticated", B, (c) => c.query("select campaign_report($1)", [cA]))).ok);
  check("seller A can call their own campaign report through their JWT", (await as("authenticated", A, (c) => c.query("select campaign_report($1)", [cA]))).ok);
  check("the application layer also refuses another seller's report", await rejects(G.campaignReport(sql, vB, cA), /not found/i));
  check("seller B cannot attach A's product to their own campaign", !(await as("authenticated", B, (c) => c.query("insert into campaign_products (campaign_id, product_id) values ($1,$2)", [cB, pA1]))).ok);
  check("a customer and anonymous visitors see no campaign data", (await count("authenticated", BUYER, "campaigns")) === 0 && (await count("authenticated", BUYER, "funnel_events")) === 0 && (await count("anon", null, "campaigns")) === 0 && (await count("anon", null, "funnel_events")) <= 0);
  check("an admin can see all campaigns", (await count("authenticated", ADMIN, "campaigns")) === 2);
  check("an order group stays private to the buyer: sellers cannot read the buyer's address", (await count("authenticated", A, "order_groups")) === 0);

  /* ---------- 7. leads: consent is mandatory ---------- */
  check("a lead without consent is refused", await rejects(G.addLead(sql, f.id, "x@y.com", false), /consent_required/));
  await G.addLead(sql, f.id, "Shopper@Example.com ", true); await G.addLead(sql, f.id, "shopper@example.com", true);
  check("a consented lead is stored once, normalised", Number((await q<{ n: number }>("select count(*)::int as n from marketing_leads where email='shopper@example.com'"))[0].n) === 1);
  check("an invalid email is rejected by the database", await rejects(G.addLead(sql, f.id, "not-an-email", true), /marketing_leads_email_check|check constraint/));
  check("leads are private to the owning seller", (await count("authenticated", A, "marketing_leads")) === 1 && (await count("authenticated", B, "marketing_leads")) === 0 && (await count("anon", null, "marketing_leads")) <= 0);

  /* ---------- 8. assisted publishing never claims "published" ---------- */
  const post = await G.schedulePost(sql, vA, { campaignId: cA, platform: "instagram", caption: "Diwali lights are here", scheduledFor: new Date(Date.now() + 86400000).toISOString() });
  check("a scheduled post starts as 'scheduled'", (await q<{ status: string }>("select status from social_posts where id=$1", [post]))[0].status === "scheduled");
  check("the database refuses the status 'published' (no API connection exists)", await rejects(q("update social_posts set status = 'published' where id = $1", [post]), /social_posts_status_check|check constraint/));
  check("another seller cannot mark a post as posted", await rejects(G.markPostedManually(sql, vB, post), /not found/i));
  await G.markPostedManually(sql, vA, post, "https://instagram.com/p/example");
  check("the seller can attest they posted it manually", (await q<{ status: string }>("select status from social_posts where id=$1", [post]))[0].status === "published_manually");

  /* ---------- 9. copilot: answers equal the database ---------- */
  const rev = await askMarketingCopilot(sql, vA, "Which campaign generated the most revenue?");
  check("copilot: names the campaign and the exact net revenue from the report", rev.answer.includes("Diwali Lights") && rev.answer.includes(formatINR(99800)) && rev.tools.includes("campaign_report"));
  const roas0 = await askMarketingCopilot(sql, vA, "What is my ROAS?");
  check("copilot: says return on spend is unavailable until spend is entered", /unavailable/i.test(roas0.answer) && /cannot see what ad platforms charged/i.test(roas0.answer));
  await G.setReportedSpend(sql, vA, cA, 49900);
  const roas1 = await askMarketingCopilot(sql, vA, "What is my ROAS?");
  check("copilot: with seller-reported spend it computes return on spend (₹998 / ₹499 = 2) and labels it seller-reported", /return on spend 2\b/.test(roas1.answer) && /seller-reported/i.test(roas1.answer));
  const conv = await askMarketingCopilot(sql, vA, "Why are people visiting but not buying?");
  check("copilot: funnel diagnosis uses the measured counts and names the biggest drop", /40 visitors/.test(conv.answer) && /Biggest drop/.test(conv.answer));
  const stock = await askMarketingCopilot(sql, vA, "Which products are running low on inventory?");
  check("copilot: lists the low-stock promoted product with its real stock (3 left: the refund restocked the unshipped unit)", /Carved Lamp/.test(stock.answer) && /3 left/.test(stock.answer));
  const promote = await askMarketingCopilot(sql, vA, "Which products should I promote?");
  check("copilot: recommends in-stock products using 30-day sales and states its limits", /Brass Diya Set/.test(promote.answer) && promote.uncertainty.length > 0);
  const other = await askMarketingCopilot(sql, vB, "Which campaign generated the most revenue?");
  check("copilot: seller B's answer contains none of seller A's data", !other.answer.includes("Diwali Lights") && other.answer.includes("Kurta Launch"));
  const small = await askMarketingCopilot(sql, vB, "Why are people visiting but not buying?");
  check("copilot: says so when there is nothing to diagnose", /No visitors/.test(small.answer));
  const unknown = await askMarketingCopilot(sql, vA, "Write me a poem");
  check("copilot: declines questions outside the data it can read", /from your own data/i.test(unknown.answer) && unknown.tools.length === 0);

  await db.stop();
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} growth studio checks passed`);
  process.exitCode = failed.length ? 1 : 0;
}
void main();
