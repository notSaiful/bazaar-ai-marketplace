import type pg from "pg";
import { withUser, type UserClaims } from "@/lib/db-user";

/** Returns and refunds on PostgreSQL. Every transition is a database function that re-checks who is asking; this file only maps results and error codes to words. */
const MESSAGES: [RegExp, string][] = [
  [/sign_in_required/, "Sign in first."],
  [/order_not_found/, "We could not find that order on your account."],
  [/not_returnable/, "Only delivered orders can be returned."],
  [/order_settled/, "This order has already been paid out to the seller, so it can no longer be returned here. Contact support."],
  [/return_window_closed/, "The return window for this order has closed."],
  [/bad_reason/, "Choose a reason for the return."],
  [/details_too_long/, "Keep the details under 1,000 characters."],
  [/nothing_selected/, "Choose at least one item to return."],
  [/item_not_in_order/, "One of those items is not part of this order."],
  [/qty_not_returnable/, "You chose more units than can still be returned."],
  [/return_not_found/, "We could not find that return."],
  [/wrong_state/, "That return has already moved on, so that step is not available any more."],
  [/empty_file/, "That file was empty."],
  [/file_too_big/, "Photos can be at most 2 MB each."],
  [/bad_file_type/, "Photos must be real JPEG, PNG or WebP images."],
  [/too_many_photos/, "You can attach up to 4 photos."],
  [/tracking_required/, "Enter the courier and the tracking number."],
  [/reason_required/, "Write a short reason so the customer understands."],
  [/bad_refund_amount/, "The refund cannot be negative or more than the customer paid for these items."],
  [/bad_inspection/, "Choose the inspection result."],
  [/shop_not_found|insufficient_role/, "Only the shop owner or a manager can do that."],
  [/admin_only/, "Only a marketplace administrator can do that."],
  [/reference_required/, "Enter the reference the payment provider gave you."],
  [/refund_split_invalid/, "That refund cannot be split between commission and payout. Check the amount."],
];
export function returnMessage(raw: string): string { for (const [re, m] of MESSAGES) if (re.test(raw)) return m; return "That did not work. Please try again."; }

export const REASONS = [["damaged", "Arrived damaged"], ["wrong_item", "Wrong item sent"], ["not_as_described", "Not as described"], ["size_fit", "Size or fit"], ["changed_mind", "Changed my mind"], ["other", "Something else"]] as const;
export const reasonLabel = (k: string) => REASONS.find(([x]) => x === k)?.[1] ?? k;
export const STATUS_LABEL: Record<string, string> = { requested: "Waiting for the seller", approved: "Approved: send it back", rejected: "Not approved", shipped_back: "On its way back", refunded: "Refunded", cancelled: "Cancelled" };
export const STATUS_TONE: Record<string, "warn" | "accent" | "ok" | "bad" | "muted"> = { requested: "warn", approved: "accent", rejected: "bad", shipped_back: "accent", refunded: "ok", cancelled: "muted" };

export interface ReturnOptions { eligible: boolean; status: string; settled: boolean; window_days: number; delivered_at: string | null; open_until: string | null; items: { id: string; title: string; qty: number; returnable: number; paid_each: number }[] }
export interface ReturnRow {
  id: string; order_id: string; status: string; reason: string; details: string | null; created_at: string; max_refund: number; refund: number | null; decision_note: string | null;
  carrier: string | null; tracking: string | null; inspection: string | null; refund_note?: string | null; items: string | null; photos: string[] | number | null; shop?: string; customer?: string; city?: string | null;
}
type Ok<T> = { ok: true; value: T }; type Bad = { ok: false; error: string };
async function run<T>(pool: pg.Pool, claims: UserClaims, sql: string, args: unknown[]): Promise<Ok<T> | Bad> {
  try { const r = await withUser(pool, claims, (c) => c.query(sql, args)); return { ok: true, value: r.rows[0]?.r as T }; } catch (e) { return { ok: false, error: returnMessage((e as Error).message) }; }
}

export const returnOptions = (pool: pg.Pool, claims: UserClaims, order: string) => run<ReturnOptions>(pool, claims, "select customer_return_options($1::uuid) as r", [order]);
export const requestReturn = (pool: pg.Pool, claims: UserClaims, order: string, items: { order_item_id: string; qty: number }[], reason: string, details: string) =>
  run<string>(pool, claims, "select customer_return_request($1::uuid, $2::jsonb, $3, $4) as r", [order, JSON.stringify(items), reason, details || null]);
export const addReturnPhoto = (pool: pg.Pool, claims: UserClaims, id: string, data: Buffer, mime: string) => run<string>(pool, claims, "select customer_return_media_add($1::uuid, $2::bytea, $3) as r", [id, data, mime]);
export const cancelReturn = (pool: pg.Pool, claims: UserClaims, id: string) => run<null>(pool, claims, "select customer_return_cancel($1::uuid) as r", [id]);
export const shipReturn = (pool: pg.Pool, claims: UserClaims, id: string, carrier: string, tracking: string) => run<null>(pool, claims, "select customer_return_ship($1::uuid, $2, $3) as r", [id, carrier, tracking]);
export const decideReturn = (pool: pg.Pool, claims: UserClaims, id: string, decision: "approve" | "reject", note: string) => run<null>(pool, claims, "select return_decide($1::uuid, $2, $3) as r", [id, decision, note || null]);
export const receiveReturn = (pool: pg.Pool, claims: UserClaims, id: string, inspection: string, restock: boolean, refundPaise: number | null, note: string) =>
  run<number>(pool, claims, "select return_receive($1::uuid, $2, $3, $4::bigint, $5) as r", [id, inspection, restock, refundPaise, note || null]);
export const confirmRefundProvider = (pool: pg.Pool, claims: UserClaims, id: string, mode: string, ref: string) => run<null>(pool, claims, "select admin_confirm_refund_provider($1::uuid, $2, $3) as r", [id, mode, ref]);

/** The signed-in customer's own returns (row security limits the rows). */
export async function customerReturns(pool: pg.Pool, claims: UserClaims, only?: string): Promise<ReturnRow[]> {
  const r = await withUser(pool, claims, (c) => c.query(
    `select r.id, r.order_id, r.status::text as status, r.reason, r.details, r.created_at, r.max_refund_paise::float8 as max_refund, r.refund_paise::float8 as refund, r.decision_note, r.carrier, r.tracking, r.inspection, r.refund_note,
            v.name as shop, (select string_agg(ri.qty || ' × ' || i.title, ', ') from return_items ri join order_items i on i.id = ri.order_item_id where ri.return_id = r.id) as items,
            (select coalesce(jsonb_agg(m.id order by m.created_at), '[]'::jsonb) from return_media m where m.return_id = r.id) as photos
       from return_requests r join vendors v on v.id = r.vendor_id
      where ($1::uuid is null or r.id = $1::uuid) order by r.created_at desc limit 100`, [only ?? null]));
  return r.rows as ReturnRow[];
}
export const sellerReturns = (pool: pg.Pool, claims: UserClaims, vendor: string, status?: string) => run<ReturnRow[]>(pool, claims, "select seller_returns_overview($1::uuid, $2) as r", [vendor, status ?? null]);
export interface AdminRefund { id: string; order_id: string; return_id: string | null; amount: number; commission_share: number; payable_share: number; promo_share: number; provider_status: string; provider_ref: string | null; created_at: string; shop: string }
export const adminReturns = (pool: pg.Pool, claims: UserClaims, status?: string, page = 1) => run<{ total: number; rows: ReturnRow[] }>(pool, claims, "select admin_returns_page($1, $2, 25) as r", [status ?? null, page]);
export const adminRefunds = (pool: pg.Pool, claims: UserClaims, page = 1) => run<{ total: number; rows: AdminRefund[] }>(pool, claims, "select admin_refunds_page($1) as r", [page]);
