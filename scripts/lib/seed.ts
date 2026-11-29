/** Seeds a Postgres (any driver with query(sql, params)) from the memory store's own seed, so both start from the same shops, prices and stock. */
import { randomUUID } from "node:crypto";
import * as S from "../../src/lib/store";

export interface Queryable { query: (sql: string, params?: unknown[]) => Promise<unknown> }

export async function seedPostgres(db: Queryable) {
  const d = S.db();
  const sellerIds = new Map<string, string>();
  const productIds = new Map<string, string>();
  for (const s of d.sellers) {
    const owner = randomUUID(), vid = randomUUID();
    await db.query("insert into auth.users (id, aud, role, email) values ($1,'authenticated','authenticated',$2)", [owner, `${s.id}@seed.test`]);
    await db.query("insert into vendors (id, owner_id, name, slug, status, commission_bps, city, tagline, art_hue, art_emoji, rating) values ($1,$2,$3,$4,$5::seller_status,$6,$7,$8,$9,$10,$11)", [vid, owner, s.name, s.slug, s.status, s.commissionBps, s.city, s.tagline, s.hue, s.emoji, s.rating]);
    sellerIds.set(s.id, vid);
  }
  for (const p of d.products) {
    const id = randomUUID();
    await db.query(`insert into products (id, vendor_id, title, title_hi, description, description_hi, category, tags, attributes, price_paise, mrp_paise, stock, status, low_stock_threshold, images, ai_generated, art_hue, art_emoji, created_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8::text[],$9::jsonb,$10,$11,$12,$13::product_status,$14,$15::text[],$16,$17,$18,$19::timestamptz)`,
      [id, sellerIds.get(p.sellerId), p.title, p.titleHi, p.description, p.descriptionHi, p.category, p.tags, JSON.stringify(p.attributes), p.price, Math.max(p.mrp, p.price), p.stock, p.status, p.lowStockThreshold, p.image ? [p.image] : [], !!p.aiGenerated, p.hue, p.emoji, p.createdAt]);
    for (const r of p.reviews) await db.query("insert into reviews (product_id, author, stars, body, verified, status, held_reason) values ($1,$2,$3,$4,$5,$6,$7)", [id, r.author.slice(0, 80), r.stars, r.text.slice(0, 1000), !!r.verified, r.held ? "held" : "published", r.heldReason ?? null]);
    // Ratings derive from published reviews (trigger); the demo seed also carries ratings from more buyers than it has written reviews.
    await db.query("update products set rating = $2, rating_count = $3 where id = $1", [id, p.rating, p.ratingCount ?? p.reviews.filter((r) => !r.held).length]);
    productIds.set(p.id, id);
  }
  return { sellerIds, productIds };
}
