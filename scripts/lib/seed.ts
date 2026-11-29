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
    await db.query("insert into vendors (id, owner_id, name, slug, status, commission_bps, city) values ($1,$2,$3,$4,$5::seller_status,$6,$7)", [vid, owner, s.name, s.slug, s.status, s.commissionBps, s.city]);
    sellerIds.set(s.id, vid);
  }
  for (const p of d.products) {
    const id = randomUUID();
    await db.query("insert into products (id, vendor_id, title, category, price_paise, mrp_paise, stock, status, low_stock_threshold) values ($1,$2,$3,$4,$5,$6,$7,$8::product_status,$9)",
      [id, sellerIds.get(p.sellerId), p.title, p.category, p.price, Math.max(p.mrp, p.price), p.stock, p.status, p.lowStockThreshold]);
    productIds.set(p.id, id);
  }
  return { sellerIds, productIds };
}
