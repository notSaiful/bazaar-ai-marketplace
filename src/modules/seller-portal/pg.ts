import type pg from "pg";
import { withUser, type UserClaims } from "@/lib/db-user";

/** Everything the Seller Portal overview and earnings pages show for one shop, read as the signed-in member (RLS decides what is visible). */
export interface Overview {
  orders: Record<string, number>;
  products: Record<string, number>;
  lowStock: number;
  money: { ready: number; pending: number; paid: number; gross: number };
}

export async function overview(pool: pg.Pool, claims: UserClaims, shop: string): Promise<Overview> {
  return withUser(pool, claims, async (c) => {
    const kv = (rows: { k: string; n: number }[]) => Object.fromEntries(rows.map((r) => [r.k, r.n]));
    const orders = kv((await c.query("select status::text as k, count(*)::int as n from orders where vendor_id = $1::uuid group by status", [shop])).rows);
    const products = kv((await c.query("select status::text as k, count(*)::int as n from products where vendor_id = $1::uuid group by status", [shop])).rows);
    const lowStock = (await c.query("select count(*)::int as n from products where vendor_id = $1::uuid and status = 'live' and stock <= low_stock_threshold", [shop])).rows[0].n as number;
    const m = (await c.query(
      `select coalesce(sum(s.payout_paise) filter (where o.status = 'delivered' and not s.settled), 0)::float8 as ready,
              coalesce(sum(s.payout_paise) filter (where o.status in ('placed','accepted','packed','shipped')), 0)::float8 as pending,
              coalesce(sum(s.payout_paise) filter (where s.settled), 0)::float8 as paid,
              coalesce(sum(o.gross_paise) filter (where o.status not in ('pending_payment','cancelled','refunded')), 0)::float8 as gross
         from orders o join order_settlements s on s.order_id = o.id where o.vendor_id = $1::uuid`, [shop])).rows[0];
    return { orders, products, lowStock, money: { ready: m.ready, pending: m.pending, paid: m.paid, gross: m.gross } };
  });
}

export interface EarningRow { id: string; created_at: string; status: string; gross: number; commission: number; payout: number; settled: boolean; items: string }
export async function earningRows(pool: pg.Pool, claims: UserClaims, shop: string): Promise<EarningRow[]> {
  return withUser(pool, claims, async (c) => (await c.query(
    `select o.id, o.created_at, o.status::text, o.gross_paise::float8 as gross, s.commission_paise::float8 as commission, s.payout_paise::float8 as payout, s.settled,
            (select string_agg(i.qty || ' × ' || i.title, ', ' order by i.title) from order_items i where i.order_id = o.id) as items
       from orders o join order_settlements s on s.order_id = o.id
      where o.vendor_id = $1::uuid and o.status not in ('pending_payment')
      order by o.created_at desc limit 100`, [shop])).rows as EarningRow[]);
}
