/**
 * Catalogue over PostgreSQL. Every query runs AS the viewer (anon for guests, authenticated for signed-in users), so row-level security
 * and the public column grants decide what is visible: drafts, suspended shops, held reviews, moderation notes and commission are never readable here.
 */
import type pg from "pg";
import { withUser, type UserClaims } from "@/lib/db-user";
import { searchIn } from "@/lib/search";
import { etaAt, etaFor, type PricedCart, type PricedGroup } from "@/lib/store";
import type { CartLine, Product, Review, Seller } from "@/lib/types";
import type { Catalogue } from "./port";

const P = `p.id, p.vendor_id, p.title, p.title_hi, p.description, p.description_hi, p.category, p.tags, p.attributes,
  p.price_paise::float8 as price, p.mrp_paise::float8 as mrp, p.stock, p.low_stock_threshold, p.status, p.images, p.ai_generated,
  p.created_at, p.updated_at, p.art_hue, p.art_emoji, p.rating::float8 as rating, p.rating_count`;
const V = `v.id, v.name, v.slug, v.tagline, v.city, v.status, v.created_at, v.art_hue, v.art_emoji, v.rating::float8 as rating`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : String(d));

type PRow = Record<string, unknown>;
const toProduct = (r: PRow, reviews: Review[] = []): Product => ({
  id: r.id as string, sellerId: r.vendor_id as string, title: r.title as string, titleHi: (r.title_hi as string) || (r.title as string),
  description: (r.description as string) ?? "", descriptionHi: (r.description_hi as string) || ((r.description as string) ?? ""),
  category: r.category as string, tags: (r.tags as string[]) ?? [], attributes: (r.attributes as Record<string, string>) ?? {},
  price: Number(r.price), mrp: Number(r.mrp), stock: Number(r.stock), lowStockThreshold: Number(r.low_stock_threshold),
  status: r.status as Product["status"], hue: Number(r.art_hue), emoji: r.art_emoji as string,
  image: ((r.images as string[]) ?? [])[0], rating: Number(r.rating), ratingCount: Number(r.rating_count), reviews,
  createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), aiGenerated: !!r.ai_generated,
});
/** Public fields only. Commission, bank and tax details are never loaded here, so they are fixed placeholders that no page can show. */
const toSeller = (r: PRow): Seller => ({
  id: r.id as string, name: r.name as string, slug: r.slug as string, tagline: (r.tagline as string) ?? "", city: (r.city as string) ?? "",
  emoji: r.art_emoji as string, hue: Number(r.art_hue), status: r.status as Seller["status"], commissionBps: 0, rating: Number(r.rating), joinedAt: iso(r.created_at),
});

export function postgresCatalogue(pool: pg.Pool, claims: UserClaims | null): Catalogue {
  const q = <T extends PRow>(text: string, params: unknown[] = []) => withUser(pool, claims, async (c) => (await c.query(text, params)).rows as T[]);
  const liveProducts = async () => (await q(`select ${P} from products p where p.status = 'live' and p.vendor_id in (select id from vendors where status = 'active') order by p.created_at desc, p.id`)).map((r) => toProduct(r));
  const sellers = async () => (await q(`select ${V} from vendors v where v.status = 'active' order by v.created_at, v.id`)).map(toSeller);
  const getSeller = async (id: string) => (UUID.test(id) ? (await q(`select ${V} from vendors v where v.id = $1::uuid`, [id])).map(toSeller)[0] : undefined);
  return {
    kind: "postgres",
    liveProducts, sellers, getSeller,
    async getProduct(id) {
      if (!UUID.test(id)) return undefined;
      const r = (await q(`select ${P} from products p where p.id = $1::uuid`, [id]))[0];
      if (!r) return undefined;
      const rev = (await q(`select id, author, body, stars, created_at, verified from reviews where product_id = $1::uuid and status = 'published' order by created_at desc, id`, [id]))
        .map((x): Review => ({ id: x.id as string, author: x.author as string, text: x.body as string, stars: Number(x.stars), at: iso(x.created_at), verified: !!x.verified }));
      return toProduct(r, rev);
    },
    isVisible: (p) => p.status === "live",
    publicReviews: (p) => p.reviews,
    async search(query, opts) { return searchIn(await liveProducts(), query, opts); },
    async stock(ids) {
      const ok = ids.filter((i) => UUID.test(i));
      const rows = ok.length ? await q(`select id, stock from products where id = any($1::uuid[])`, [ok]) : [];
      const m = new Map(rows.map((r) => [r.id as string, Number(r.stock)]));
      return Object.fromEntries(ids.map((i) => [i, m.get(i) ?? 0]));
    },
    async priceCart(lines: CartLine[]): Promise<PricedCart> {
      const issues: string[] = [];
      const ids = [...new Set(lines.map((l) => l.productId).filter((i) => UUID.test(i)))];
      const rows = ids.length ? await q(`select ${P} from products p where p.id = any($1::uuid[]) and p.status = 'live' and p.vendor_id in (select id from vendors where status = 'active')`, [ids]) : [];
      const byId = new Map(rows.map((r) => [r.id as string, toProduct(r)]));
      const shops = new Map((await sellers()).map((s) => [s.id, s]));
      const groups = new Map<string, PricedGroup>();
      for (const l of lines) {
        const p = byId.get(l.productId);
        if (!p) { issues.push(`${l.productId} is no longer available`); continue; }
        let qty = Math.max(1, Math.floor(l.qty) || 1), issue: string | undefined;
        if (p.stock <= 0) { issues.push(`${p.title} is out of stock`); continue; }
        if (qty > p.stock) { qty = p.stock; issue = `Only ${p.stock} left`; issues.push(`${p.title}: only ${p.stock} left, quantity adjusted`); }
        const seller = shops.get(p.sellerId); if (!seller) continue;
        const g: PricedGroup = groups.get(seller.id) ?? { seller, lines: [], subtotal: 0, eta: etaFor(seller.city), etaAt: etaAt(seller.city) };
        g.lines.push({ product: p, qty, lineTotal: p.price * qty, issue }); g.subtotal += p.price * qty; groups.set(seller.id, g);
      }
      const gs = [...groups.values()];
      return { groups: gs, total: gs.reduce((a, g) => a + g.subtotal, 0), count: gs.reduce((a, g) => a + g.lines.reduce((x, l) => x + l.qty, 0), 0), issues };
    },
  };
}
