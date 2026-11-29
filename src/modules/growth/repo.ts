/** Growth Studio data access (PostgreSQL). Every function that touches a campaign verifies the vendor owns it; RLS is the second layer. */
import { randomBytes } from "node:crypto";
import type { Sql } from "../../lib/commerce/postgres";
import { CampaignInput, type FunnelSectionT, type Strategy } from "./schemas";

export class GrowthError extends Error { constructor(public code: string, message: string) { super(message); } }
const one = async <T>(sql: Sql, text: string, params: unknown[] = []) => (await sql.query<T>(text, params))[0];

export async function assertOwns(sql: Sql, vendorId: string, campaignId: string) {
  const r = await sql.query("select 1 from campaigns where id = $1::uuid and vendor_id = $2::uuid", [campaignId, vendorId]);
  if (!r.length) throw new GrowthError("not_found", "Campaign not found");
}

export async function createCampaign(sql: Sql, vendorId: string, raw: unknown): Promise<string> {
  const input = CampaignInput.parse(raw);
  const ids = [...new Set(input.productIds)];
  const owned = await sql.query("select id from products where vendor_id = $1::uuid and id = any($2::uuid[]) and status in ('live', 'draft')", [vendorId, ids]);
  if (owned.length !== ids.length) throw new GrowthError("foreign_product", "Every product in a campaign must belong to your shop");
  const row = await one<{ id: string }>(sql,
    `with c as (insert into campaigns (vendor_id, name, objective, audience, channel, budget_paise) values ($1::uuid, $2, $3, $4, $5, $6) returning id),
          cp as (insert into campaign_products (campaign_id, product_id) select c.id, unnest($7::uuid[]) from c)
     select id from c`,
    [vendorId, input.name, input.objective, input.audience ?? null, input.channel, input.budgetPaise, ids]);
  return row.id;
}

export interface CampaignRow { id: string; name: string; objective: string; channel: string; status: string; budget_paise: number; reported_spend_paise: number | null; strategy: Partial<Strategy>; ai_meta: Record<string, unknown>; created_at: string; products: number; generating?: boolean }
export const listCampaigns = (sql: Sql, vendorId: string) => sql.query<CampaignRow>(
  `select c.id, c.name, c.objective, c.channel, c.status, c.budget_paise::float8 as budget_paise, c.reported_spend_paise::float8 as reported_spend_paise, c.strategy, c.ai_meta, c.created_at,
          (select count(*)::int from campaign_products cp where cp.campaign_id = c.id) as products
   from campaigns c where c.vendor_id = $1::uuid order by c.created_at desc`, [vendorId]);

export async function getCampaign(sql: Sql, vendorId: string, id: string) {
  await assertOwns(sql, vendorId, id);
  const [campaign] = (await sql.query<CampaignRow>(`select c.*, c.budget_paise::float8 as budget_paise, c.reported_spend_paise::float8 as reported_spend_paise, 0 as products,
            (c.ai_meta->>'status' = 'generating' and (c.ai_meta->>'at')::timestamptz > now() - interval '10 minutes') as generating from campaigns c where id = $1::uuid`, [id]));
  const products = await sql.query<{ id: string; title: string; price_paise: number; stock: number; status: string }>(
    `select p.id, p.title, p.price_paise::float8 as price_paise, p.stock, p.status from campaign_products cp join products p on p.id = cp.product_id where cp.campaign_id = $1::uuid order by p.title`, [id]);
  const assets = await sql.query<{ id: string; kind: string; title: string; body: unknown; status: string; warnings: string[]; ai_generated: boolean }>("select id, kind, title, body, status, warnings, ai_generated from campaign_assets where campaign_id = $1::uuid order by created_at, kind", [id]);
  const funnel = (await sql.query<{ id: string; slug: string; status: string; title: string }>("select id, slug, status, title from funnel_pages where campaign_id = $1::uuid", [id]))[0] ?? null;
  const posts = await sql.query<{ id: string; platform: string; caption: string; scheduled_for: string | null; status: string; posted_url: string | null }>("select id, platform, caption, scheduled_for, status, posted_url from social_posts where campaign_id = $1::uuid order by scheduled_for nulls last, created_at", [id]);
  return { campaign, products, assets, funnel, posts };
}

export async function saveGenerated(sql: Sql, vendorId: string, id: string, strategy: Strategy, aiMeta: object, assets: { kind: string; title: string; body: unknown; warnings: string[] }[]) {
  await assertOwns(sql, vendorId, id);
  await sql.query("update campaigns set strategy = $2::jsonb, ai_meta = $3::jsonb, updated_at = now() where id = $1::uuid", [id, JSON.stringify(strategy), JSON.stringify(aiMeta)]);
  await sql.query("delete from campaign_assets where campaign_id = $1::uuid and status = 'draft' and ai_generated", [id]); // approved assets are kept
  for (const a of assets) await sql.query("insert into campaign_assets (campaign_id, kind, title, body, warnings) values ($1::uuid, $2, $3, $4::jsonb, $5::text[])", [id, a.kind, a.title, JSON.stringify(a.body), a.warnings]);
}

export const approveAsset = async (sql: Sql, vendorId: string, assetId: string) => {
  const r = await sql.query("update campaign_assets a set status = 'approved' from campaigns c where a.id = $1::uuid and c.id = a.campaign_id and c.vendor_id = $2::uuid returning a.id", [assetId, vendorId]);
  if (!r.length) throw new GrowthError("not_found", "Asset not found");
};

const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "campaign";

export async function createFunnel(sql: Sql, vendorId: string, campaignId: string): Promise<{ id: string; slug: string }> {
  await assertOwns(sql, vendorId, campaignId);
  const existing = await one<{ id: string; slug: string }>(sql, "select id, slug from funnel_pages where campaign_id = $1::uuid", [campaignId]);
  if (existing) return existing;
  const c = await one<{ name: string; strategy: Partial<Strategy> }>(sql, "select name, strategy from campaigns where id = $1::uuid", [campaignId]);
  if (!c.strategy?.landingSections?.length) throw new GrowthError("no_strategy", "Generate the campaign strategy first");
  const sections: FunnelSectionT[] = [...c.strategy.landingSections.slice(0, 1), { type: "products", heading: "Shop this collection", body: "" }, ...c.strategy.landingSections.slice(1)];
  const slug = `${slugify(c.name)}-${randomBytes(2).toString("hex")}`;
  return one<{ id: string; slug: string }>(sql, "insert into funnel_pages (campaign_id, vendor_id, slug, title, sections) values ($1::uuid, $2::uuid, $3, $4, $5::jsonb) returning id, slug", [campaignId, vendorId, slug, c.name, JSON.stringify(sections)]) as Promise<{ id: string; slug: string }>;
}

export async function updateFunnelSections(sql: Sql, vendorId: string, campaignId: string, sections: FunnelSectionT[]) {
  await assertOwns(sql, vendorId, campaignId);
  await sql.query("update funnel_pages set sections = $2::jsonb where campaign_id = $1::uuid", [campaignId, JSON.stringify(sections)]);
}
export async function publishFunnel(sql: Sql, vendorId: string, campaignId: string) {
  await assertOwns(sql, vendorId, campaignId);
  const r = await sql.query("update funnel_pages set status = 'published', published_at = coalesce(published_at, now()) where campaign_id = $1::uuid returning id", [campaignId]);
  if (!r.length) throw new GrowthError("no_funnel", "Create the landing page first");
  await sql.query("update campaigns set status = 'active', updated_at = now() where id = $1::uuid and status = 'draft'", [campaignId]);
}

export interface PublicFunnel { id: string; slug: string; title: string; sections: FunnelSectionT[]; campaignId: string; shop: { name: string; city: string | null }; products: { id: string; title: string; price_paise: number; stock: number }[] }
export async function getPublishedFunnel(sql: Sql, slug: string): Promise<PublicFunnel | null> {
  const f = await one<{ id: string; slug: string; title: string; sections: FunnelSectionT[]; campaign_id: string; vendor_id: string }>(sql, "select id, slug, title, sections, campaign_id, vendor_id from funnel_pages where slug = $1 and status = 'published'", [slug]);
  if (!f) return null;
  const v = await one<{ name: string; city: string | null }>(sql, "select name, city from vendors where id = $1::uuid and status = 'active'", [f.vendor_id]);
  if (!v) return null; // a suspended shop's landing pages disappear with it
  const products = await sql.query<PublicFunnel["products"][number]>(
    "select p.id, p.title, p.price_paise::float8 as price_paise, p.stock from campaign_products cp join products p on p.id = cp.product_id where cp.campaign_id = $1::uuid and p.status = 'live' order by p.title", [f.campaign_id]);
  return { id: f.id, slug: f.slug, title: f.title, sections: f.sections, campaignId: f.campaign_id, shop: v, products };
}

export const recordEvent = (sql: Sql, funnelId: string, visitor: string, event: "visit" | "product_view" | "add_to_cart" | "checkout_start" | "lead", productId?: string | null, utm: Record<string, string> = {}) =>
  sql.query("select record_funnel_event($1::uuid, $2, $3, $4::uuid, $5::jsonb, null)", [funnelId, visitor, event, productId ?? null, JSON.stringify(cleanUtm(utm))]);

/** Only the standard UTM keys, short strings: nothing else a browser sends is stored. */
export const cleanUtm = (u: Record<string, string>) => Object.fromEntries(["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].filter((k) => typeof u[k] === "string" && u[k]).map((k) => [k, u[k].slice(0, 80)]));

export async function funnelCheckout(sql: Sql, a: { funnelId: string; visitor: string; buyer: object; lines: { productId: string; qty: number }[]; utm?: Record<string, string>; idempotencyKey?: string }) {
  try {
    const r = await one<{ r: { group_id: string; total: number; orders: unknown[] } }>(sql, "select create_funnel_checkout($1::uuid, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6) as r",
      [a.funnelId, a.visitor, JSON.stringify(a.buyer), JSON.stringify(a.lines.map((l) => ({ product_id: l.productId, qty: l.qty }))), JSON.stringify(cleanUtm(a.utm ?? {})), a.idempotencyKey ?? null]);
    return { ok: true as const, groupId: r.r.group_id, total: Number(r.r.total) };
  } catch (e) {
    const m = (e as Error).message;
    if (m.includes("product_not_in_this_funnel")) return { ok: false as const, error: "That product is not part of this page" };
    if (m.includes("cart_empty")) return { ok: false as const, error: "Sorry, that item just sold out" };
    if (m.includes("funnel_not_published")) return { ok: false as const, error: "This page is not available" };
    return { ok: false as const, error: m };
  }
}

export interface CampaignReport {
  campaign_id: string;
  measured: { visitors: number; product_views: number; add_to_cart: number; checkouts_started: number; orders: number; revenue_paise: number; refunded_paise: number; net_revenue_paise: number; platform_commission_paise: number; visitor_to_order_rate: number | null; average_order_value_paise: number | null };
  seller_reported: { ad_spend_paise: number | null; roas: number | null };
  unavailable: string[]; basis: string;
}
export async function campaignReport(sql: Sql, vendorId: string, campaignId: string): Promise<CampaignReport> {
  await assertOwns(sql, vendorId, campaignId);
  const r = await one<{ r: CampaignReport }>(sql, "select campaign_report($1::uuid) as r", [campaignId]);
  return r.r;
}
export async function setReportedSpend(sql: Sql, vendorId: string, campaignId: string, paise: number | null) {
  await assertOwns(sql, vendorId, campaignId);
  if (paise !== null && (!Number.isInteger(paise) || paise < 0)) throw new GrowthError("bad_amount", "Spend must be a whole number of paise, zero or more");
  await sql.query("update campaigns set reported_spend_paise = $2::bigint, updated_at = now() where id = $1::uuid", [campaignId, paise]);
}

export const addLead = (sql: Sql, funnelId: string, email: string, consent: boolean) => sql.query("select record_lead($1::uuid, $2, $3)", [funnelId, email, consent]);

export async function schedulePost(sql: Sql, vendorId: string, a: { campaignId: string; platform: string; caption: string; scheduledFor?: string | null; assetId?: string | null }) {
  await assertOwns(sql, vendorId, a.campaignId);
  const r = await one<{ id: string }>(sql, "insert into social_posts (campaign_id, vendor_id, platform, caption, scheduled_for, asset_id, status) values ($1::uuid, $2::uuid, $3, $4, $5::timestamptz, $6::uuid, $7) returning id",
    [a.campaignId, vendorId, a.platform, a.caption, a.scheduledFor ?? null, a.assetId ?? null, a.scheduledFor ? "scheduled" : "draft"]);
  return r.id;
}
/** The seller attests they posted it themselves. There is no API connection, so the system never reports "published". */
export async function markPostedManually(sql: Sql, vendorId: string, postId: string, url?: string) {
  const r = await sql.query("update social_posts set status = 'published_manually', posted_url = $3 where id = $1::uuid and vendor_id = $2::uuid returning id", [postId, vendorId, url ?? null]);
  if (!r.length) throw new GrowthError("not_found", "Post not found");
}

/** Background-generation status shown in the UI (stored beside the AI metadata; replaced when generation succeeds). */
export async function setGenerationState(sql: Sql, vendorId: string, campaignId: string, state: { status: "generating" | "failed"; error?: string }) {
  await assertOwns(sql, vendorId, campaignId);
  await sql.query("update campaigns set ai_meta = ai_meta || $2::jsonb, updated_at = now() where id = $1::uuid", [campaignId, JSON.stringify({ ...state, at: new Date().toISOString() })]);
}
