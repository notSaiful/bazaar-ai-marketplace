import type pg from "pg";
import { withUser, type UserClaims } from "@/lib/db-user";
import { describe, id, type Fail } from "@/modules/seller-catalogue/pg";
import { formatINR } from "@/lib/money";

/** Reels on PostgreSQL. Every read runs as the viewer's own database identity (anon for guests), so RLS decides what is visible; every change is a database function. */

const MESSAGES: [RegExp, string][] = [
  [/shop_not_active/, "Your shop must be approved before reels can be submitted or published."],
  [/video_required/, "Add a video first."],
  [/product_required/, "Tag at least one of your products."],
  [/wrong_state/, "That action is not available for this reel right now."],
  [/archive_first/, "Take the reel off the feed first (unpublish), then delete it."],
  [/reel_removed/, "A moderator removed this reel, so it cannot be edited. Contact support to appeal."],
  [/reel_not_found/, "That reel was not found."],
  [/file_too_big/, "That file is too large."],
  [/bad_file_type/, "That file is not a supported video or image."],
  [/upload_limit/, "You have uploaded a lot today. Try again tomorrow."],
  [/empty_file/, "That file is empty."],
  [/admin_only/, "Only a marketplace administrator can do that."],
  [/reason_required/, "Please give a short reason."],
  [/product_not_in_shop/, "You can only tag your own products."],
];
export function reelError(raw: string): Fail {
  if (!/validation:/.test(raw)) for (const [re, msg] of MESSAGES) if (re.test(raw)) return { ok: false, error: msg };
  return describe(raw);
}
async function run<T>(pool: pg.Pool, claims: UserClaims | null, sql: string, args: unknown[]): Promise<{ ok: true; value: T } | Fail> {
  try { const r = await withUser(pool, claims, (c) => c.query(sql, args)); return { ok: true, value: r.rows[0]?.r as T }; }
  catch (e) { return reelError((e as Error).message); }
}

export interface FeedProduct { id: string; title: string; price: string; image: string; stock: number }
export interface FeedReel {
  id: string; title: string; caption: string; durationSec: number; publishedAt: string;
  video: string; poster: string;
  shop: { id: string; name: string; city?: string };
  products: (FeedProduct & { lowStock: number; category: string; description: string; rating: number; ratingCount: number })[];
  likes: number; liked: boolean; saved: boolean;
}
export const mediaUrl = (mid: string) => `/api/reels/media/${mid}`;

/** Published reels, newest first. `before` pages by publish time; `only` opens one reel (a shared link) and is still subject to the same visibility rules. */
export async function feed(pool: pg.Pool, claims: UserClaims | null, o: { before?: string; limit?: number; only?: string; vendor?: string; product?: string; category?: string } = {}): Promise<FeedReel[]> {
  const limit = Math.min(Math.max(o.limit ?? 8, 1), 24);
  return withUser(pool, claims, async (c) => {
    const rows = (await c.query(
      `select r.id, r.title, r.caption, r.duration_sec::float8 as dur, r.published_at, r.video_media_id, r.poster_media_id, v.id as shop_id, v.name as shop_name, v.city as shop_city,
              (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'price', p.price_paise::float8, 'image', p.images[1], 'stock', p.stock, 'low', p.low_stock_threshold, 'category', p.category, 'description', p.description, 'rating', p.rating, 'ratingCount', p.rating_count) order by rp.position), '[]'::jsonb)
                 from reel_products rp join products p on p.id = rp.product_id and p.status = 'live' where rp.reel_id = r.id) as products
         from reels r join vendors v on v.id = r.vendor_id
        where r.status = 'published' and r.deleted_at is null and r.video_media_id is not null
          and exists (select 1 from reel_products rp join products p on p.id = rp.product_id and p.status = 'live' where rp.reel_id = r.id)
          and ($1::timestamptz is null or r.published_at < $1::timestamptz)
          and ($2::uuid is null or r.id = $2::uuid)
          and ($3::uuid is null or r.vendor_id = $3::uuid)
          and ($4::uuid is null or exists (select 1 from reel_products x where x.reel_id = r.id and x.product_id = $4::uuid))
          and ($5::text is null or $5::text = any(r.categories))
        order by r.published_at desc limit $6`,
      [o.before ?? null, o.only && id(o.only) ? o.only : null, o.vendor && id(o.vendor) ? o.vendor : null, o.product && id(o.product) ? o.product : null, o.category ?? null, limit])).rows;
    if (!rows.length) return [];
    const st = new Map<string, { likes: number; liked: boolean; saved: boolean }>(
      (await c.query("select reel_id, likes::int as likes, liked, saved from reel_public_state($1::uuid[])", [rows.map((r) => r.id)])).rows.map((r) => [r.reel_id as string, r]));
    return rows.map((r) => ({
      id: r.id, title: r.title, caption: r.caption, durationSec: Number(r.dur ?? 0), publishedAt: new Date(r.published_at).toISOString(),
      video: mediaUrl(r.video_media_id), poster: r.poster_media_id ? mediaUrl(r.poster_media_id) : (r.products[0]?.image ?? ""),
      shop: { id: r.shop_id, name: r.shop_name, ...(r.shop_city ? { city: r.shop_city } : {}) },
      products: (r.products as { id: string; title: string; price: number; image: string; stock: number; low: number; category: string; description: string | null; rating: number | string | null; ratingCount: number | null }[]).map((p) => ({ id: p.id, title: p.title, price: formatINR(p.price), image: p.image ?? "", stock: Number(p.stock), lowStock: Number(p.low ?? 5), category: p.category ?? "", description: p.description ?? "", rating: Number(p.rating ?? 0), ratingCount: Number(p.ratingCount ?? 0) })),
      likes: st.get(r.id)?.likes ?? 0, liked: st.get(r.id)?.liked ?? false, saved: st.get(r.id)?.saved ?? false,
    }));
  });
}

/** Bytes of a reel's video or cover. Visible only if the reel is published, or the caller is on the shop's team or an administrator (RLS). Supports byte ranges. */
export async function readMedia(pool: pg.Pool, claims: UserClaims | null, media: string, range?: { start: number; end: number }) {
  if (!id(media)) return null;
  return withUser(pool, claims, async (c) => {
    const head = (await c.query("select mime, size_bytes, exists (select 1 from reels r where (r.video_media_id = m.id or r.poster_media_id = m.id) and r.status = 'published') as pub from reel_media m where m.id = $1::uuid", [media])).rows[0] as { mime: string; size_bytes: number; pub: boolean } | undefined;
    if (!head) return null;
    const a = range ? Math.max(0, range.start) : 0, b = range ? Math.min(head.size_bytes - 1, range.end) : head.size_bytes - 1;
    if (a > b || a >= head.size_bytes) return { mime: head.mime, size: head.size_bytes, pub: head.pub, bytes: Buffer.alloc(0), start: a, end: b, invalid: true };
    const bytes = (await c.query("select substring(data from $2::int for $3::int) as chunk from reel_media where id = $1::uuid", [media, a + 1, b - a + 1])).rows[0]?.chunk as Buffer;
    return { mime: head.mime, size: head.size_bytes, pub: head.pub, bytes, start: a, end: b, invalid: false };
  });
}

export const addMediaRow = (pool: pg.Pool, claims: UserClaims, vendor: string, kind: "video" | "poster", mime: string, data: Buffer, meta: { durationSec?: number; width?: number; height?: number } = {}) =>
  !id(vendor) ? Promise.resolve(reelError("shop_not_found")) : run<string>(pool, claims, "select reel_media_add($1::uuid, $2, $3, $4::bytea, $5::numeric, $6::int, $7::int) as r", [vendor, kind, mime, data, meta.durationSec ?? null, meta.width ?? null, meta.height ?? null]);

export interface ReelInput { title: string; caption: string; video_media_id: string | null; poster_media_id: string | null; product_ids: string[]; categories: string[] }
export const saveReel = (pool: pg.Pool, claims: UserClaims, vendor: string, reel: string | null, data: Partial<ReelInput>) =>
  run<string>(pool, claims, "select reel_save($1::uuid, $2::uuid, $3::jsonb) as r", [vendor, reel && id(reel) ? reel : null, JSON.stringify(data)]);
export const reelAction = (pool: pg.Pool, claims: UserClaims, action: "submit" | "publish" | "unpublish" | "delete", reel: string) =>
  !id(reel) ? Promise.resolve(reelError("reel_not_found")) : run<string | null>(pool, claims, `select reel_${action}($1::uuid) as r`, [reel]);

export interface SellerReel {
  id: string; title: string; caption: string; status: string; review_note: string | null; duration_sec: number | null; created_at: string; published_at: string | null;
  video_media_id: string | null; poster_media_id: string | null; products: { id: string; title: string }[];
  views: number; clicks: number; shares: number; likes: number; saves: number;
  log: { action: string; reason: string | null; at: string }[];
}
export async function sellerReels(pool: pg.Pool, claims: UserClaims, vendor: string): Promise<SellerReel[]> {
  return withUser(pool, claims, async (c) => {
    const rows = (await c.query(
      `select r.id, r.title, r.caption, r.status::text as status, r.review_note, r.duration_sec::float8 as duration_sec, r.created_at, r.published_at, r.video_media_id, r.poster_media_id,
              (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title) order by rp.position), '[]'::jsonb) from reel_products rp join products p on p.id = rp.product_id where rp.reel_id = r.id) as products
         from reels r where r.vendor_id = $1::uuid and r.deleted_at is null order by r.created_at desc limit 100`, [vendor])).rows;
    const stats = new Map((await c.query("select * from reel_stats($1::uuid)", [vendor])).rows.map((s) => [s.reel_id as string, s]));
    const logs = (await c.query("select reel_id, action, reason, at from reel_moderation_log where vendor_id = $1::uuid order by id desc limit 400", [vendor])).rows;
    return rows.map((r) => ({
      ...r, products: r.products, created_at: new Date(r.created_at).toISOString(), published_at: r.published_at ? new Date(r.published_at).toISOString() : null,
      views: Number(stats.get(r.id)?.views ?? 0), clicks: Number(stats.get(r.id)?.product_clicks ?? 0), shares: Number(stats.get(r.id)?.shares ?? 0), likes: Number(stats.get(r.id)?.likes ?? 0), saves: Number(stats.get(r.id)?.saves ?? 0),
      log: logs.filter((l) => l.reel_id === r.id).slice(0, 6).map((l) => ({ action: l.action as string, reason: l.reason as string | null, at: new Date(l.at).toISOString() })),
    }));
  });
}

export async function reelForEdit(pool: pg.Pool, claims: UserClaims, reel: string) {
  if (!id(reel)) return null;
  return withUser(pool, claims, async (c) => {
    const r = (await c.query("select r.id, r.vendor_id, r.title, r.caption, r.status::text as status, r.review_note, r.categories, r.video_media_id, r.poster_media_id, r.duration_sec::float8 as duration_sec from reels r where r.id = $1::uuid and r.deleted_at is null", [reel])).rows[0];
    if (!r) return null;
    const products = (await c.query("select product_id from reel_products where reel_id = $1::uuid order by position", [reel])).rows.map((x) => x.product_id as string);
    return { ...r, products } as { id: string; vendor_id: string; title: string; caption: string; status: string; review_note: string | null; categories: string[]; video_media_id: string | null; poster_media_id: string | null; duration_sec: number | null; products: string[] };
  });
}

export async function shopProducts(pool: pg.Pool, claims: UserClaims, vendor: string) {
  return withUser(pool, claims, async (c) => (await c.query("select id, title, status::text as status from products where vendor_id = $1::uuid and status in ('live','draft','pending_review') order by (status = 'live') desc, title limit 300", [vendor])).rows as { id: string; title: string; status: string }[]);
}
export async function categoryList(pool: pg.Pool, claims: UserClaims | null) {
  return withUser(pool, claims, async (c) => (await c.query("select slug, name from categories where status = 'active' order by position, name")).rows as { slug: string; name: string }[]);
}

/* ---- shoppers ---- */
export const toggle = (pool: pg.Pool, claims: UserClaims, reel: string, kind: "like" | "save") => !id(reel) ? Promise.resolve(reelError("reel_not_found")) : run<boolean>(pool, claims, "select reel_toggle($1::uuid, $2) as r", [reel, kind]);
export const report = (pool: pg.Pool, claims: UserClaims, reel: string, reason: string) => !id(reel) ? Promise.resolve(reelError("reel_not_found")) : run<null>(pool, claims, "select reel_report($1::uuid, $2) as r", [reel, reason]);
export const recordEvent = (pool: pg.Pool, claims: UserClaims | null, reel: string, kind: "view" | "product_click" | "share", visitor: string | null, product: string | null) =>
  !id(reel) ? Promise.resolve(reelError("reel_not_found")) : run<null>(pool, claims, "select reel_event($1::uuid, $2, $3, $4::uuid) as r", [reel, kind, visitor, product && id(product) ? product : null]);

/* ---- moderation ---- */
export interface QueueReel { id: string; title: string; caption: string; status: string; shop: string; shop_status: string; created_at: string; duration_sec: number | null; video_media_id: string | null; poster_media_id: string | null; products: { id: string; title: string; status: string }[]; open_reports: number; review_note: string | null }
export async function moderationQueue(pool: pg.Pool, claims: UserClaims, filter: "pending_review" | "published" | "removed" | "all") {
  return withUser(pool, claims, async (c) => (await c.query(
    `select r.id, r.title, r.caption, r.status::text as status, v.name as shop, v.status::text as shop_status, r.created_at, r.duration_sec::float8 as duration_sec, r.video_media_id, r.poster_media_id, r.review_note,
            (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'status', p.status::text) order by rp.position), '[]'::jsonb) from reel_products rp join products p on p.id = rp.product_id where rp.reel_id = r.id) as products,
            (select count(*)::int from reel_reports x where x.reel_id = r.id and x.status = 'open') as open_reports
       from reels r join vendors v on v.id = r.vendor_id
      where r.deleted_at is null and ($1 = 'all' or r.status::text = $1) and r.status <> 'draft'
      order by (r.status = 'pending_review') desc, r.created_at desc limit 100`, [filter])).rows as QueueReel[]);
}
export async function openReports(pool: pg.Pool, claims: UserClaims) {
  return withUser(pool, claims, async (c) => (await c.query(
    `select x.id, x.reel_id, x.reason, x.created_at, r.title, r.status::text as reel_status, v.name as shop from reel_reports x join reels r on r.id = x.reel_id join vendors v on v.id = r.vendor_id where x.status = 'open' order by x.created_at limit 100`)).rows as { id: string; reel_id: string; reason: string; created_at: string; title: string; reel_status: string; shop: string }[]);
}
export async function moderationLog(pool: pg.Pool, claims: UserClaims) {
  return withUser(pool, claims, async (c) => (await c.query(
    `select l.at, l.action, l.reason, r.title, v.name as shop from reel_moderation_log l left join reels r on r.id = l.reel_id left join vendors v on v.id = l.vendor_id order by l.id desc limit 25`)).rows as { at: string; action: string; reason: string | null; title: string | null; shop: string | null }[]);
}
export const moderate = (pool: pg.Pool, claims: UserClaims, reel: string, decision: "approve" | "reject" | "remove" | "restore", reason: string | null) =>
  !id(reel) ? Promise.resolve(reelError("reel_not_found")) : run<null>(pool, claims, "select reel_moderate($1::uuid, $2, $3) as r", [reel, decision, reason]);
export const resolveReport = (pool: pg.Pool, claims: UserClaims, reportId: string, action: "dismiss" | "remove", note: string | null) =>
  !id(reportId) ? Promise.resolve(reelError("reel_not_found")) : run<null>(pool, claims, "select reel_report_resolve($1::uuid, $2, $3) as r", [reportId, action, note]);
export const setModeration = (pool: pg.Pool, claims: UserClaims, required: boolean) => run<null>(pool, claims, "select reel_set_moderation($1::boolean) as r", [required]);
export async function moderationRequired(pool: pg.Pool): Promise<boolean> {
  return withUser(pool, null, async (c) => (await c.query("select require_moderation from reel_settings")).rows[0]?.require_moderation ?? true);
}
