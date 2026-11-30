import type pg from "pg";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser, type UserClaims } from "@/lib/db-user";
import { describe, id as isId, type Fail } from "@/modules/seller-catalogue/pg";

/** Coupons on PostgreSQL: the shopper's preview (same pricing function as checkout) and the management of platform and shop coupons. */
const MESSAGES: [RegExp, string][] = [
  [/coupon_not_found/, "That code is not valid."],
  [/coupon_inactive/, "That offer is not active."],
  [/coupon_expired/, "That offer has expired."],
  [/coupon_not_started/, "That offer has not started yet."],
  [/coupon_exhausted/, "That offer has been fully used."],
  [/coupon_user_limit/, "You have already used that offer the number of times allowed."],
  [/coupon_not_applicable/, "That offer does not apply to anything in your basket."],
  [/coupon_min_order:(\d+)/, "Spend at least ₹$1 on eligible items to use that offer."],
  [/sign_in_required/, "Sign in to use a coupon."],
  [/cart_empty/, "Your basket is empty."],
  [/admin_only/, "Only a marketplace administrator can do that."],
  [/shop_not_found/, "That shop was not found."],
  [/insufficient_role/, "Your role in this shop does not allow that. Ask the owner."],
  [/coupon_not_found/, "That coupon was not found."],
];
export function couponMessage(raw: string): string {
  const m = /coupon_min_order:(\d+)/.exec(raw);
  if (m) return `Spend at least ₹${(Number(m[1]) / 100).toLocaleString("en-IN")} on eligible items to use that offer.`;
  if (!/validation:/.test(raw)) for (const [re, msg] of MESSAGES) if (re.test(raw)) return msg;
  return describe(raw).error;
}

export interface CouponPreview { code: string; title: string; fundedBy: "platform" | "seller"; discount: number; perVendor: Record<string, number> }
/** What this coupon does to this basket for the signed-in shopper, or why it cannot be used. Never reserves anything. */
export async function previewCoupon(lines: { productId: string; variantId?: string; qty: number }[], code: string): Promise<{ ok: true; coupon: CouponPreview } | { ok: false; error: string }> {
  const a = await getAuth(); const pool = getPool();
  if (!pool) return { ok: false, error: "Coupons are not available." };
  if (!a.user || !a.claims) return { ok: false, error: "Sign in to use a coupon." };
  try {
    const r = await withUser(pool, a.claims, async (c) => (await c.query("select coupon_preview($1::jsonb, $2) as r", [JSON.stringify(lines.filter((l) => isId(l.productId)).map((l) => ({ product_id: l.productId, variant_id: l.variantId ?? null, qty: l.qty }))), code])).rows[0].r) as { code: string; title: string; funded_by: "platform" | "seller"; total: number; per_vendor: Record<string, number> };
    return { ok: true, coupon: { code: r.code, title: r.title, fundedBy: r.funded_by, discount: Number(r.total), perVendor: Object.fromEntries(Object.entries(r.per_vendor).map(([k, v]) => [k, Number(v)])) } };
  } catch (e) { return { ok: false, error: couponMessage((e as Error).message) }; }
}

export interface CouponRow {
  id: string; code: string; title: string; kind: "percent" | "fixed"; value: number; min_order: number; max_discount: number | null; starts_at: string; ends_at: string | null;
  total_limit: number | null; per_customer_limit: number; scope: string; vendor_id: string | null; categories: string[]; product_count: number; active: boolean; created_at: string;
  redemptions: number; discount_given: number; recent: { group: string; discount: number; status: string; at: string }[];
}
async function run<T>(pool: pg.Pool, claims: UserClaims, sql: string, args: unknown[]): Promise<{ ok: true; value: T } | Fail> {
  try { const r = await withUser(pool, claims, (c) => c.query(sql, args)); return { ok: true, value: r.rows[0]?.r as T }; } catch (e) { const raw = (e as Error).message; return /validation:/.test(raw) ? describe(raw) : { ok: false, error: couponMessage(raw) }; }
}
export const listCoupons = (pool: pg.Pool, claims: UserClaims, vendor: string | null) => run<CouponRow[]>(pool, claims, "select coupon_overview($1::uuid) as r", [vendor]);
export const saveCoupon = (pool: pg.Pool, claims: UserClaims, vendor: string | null, coupon: string | null, data: Record<string, unknown>) =>
  run<string>(pool, claims, "select coupon_save($1::uuid, $2::uuid, $3::jsonb) as r", [vendor, coupon, JSON.stringify(data)]);
export const setCouponActive = (pool: pg.Pool, claims: UserClaims, coupon: string, active: boolean) => run<null>(pool, claims, "select coupon_set_active($1::uuid, $2::boolean) as r", [coupon, active]);
