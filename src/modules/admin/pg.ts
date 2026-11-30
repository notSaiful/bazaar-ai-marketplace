import { redirect } from "next/navigation";
import type pg from "pg";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser, type UserClaims } from "@/lib/db-user";

/** The Admin Control Centre's database access. Every call runs as the signed-in administrator; the database re-checks the role in each function. */
export interface AdminCtx { pool: pg.Pool; claims: UserClaims; userId: string }

export async function adminCtx(next = "/admin"): Promise<AdminCtx> {
  const a = await getAuth(); const pool = getPool();
  if (!a.user) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (a.user.role !== "admin" || !a.claims || !pool) redirect("/admin");   // the layout shows "Administrators only"
  return { pool, claims: a.claims, userId: a.user.id };
}

const MESSAGES: [RegExp, string][] = [
  [/admin_only/, "Only a marketplace administrator can do that."],
  [/nothing_eligible/, "Nothing is eligible for settlement for this shop right now (delivered orders become eligible after the hold period)."],
  [/second_approver_required/, "A different administrator must approve this settlement (four-eyes control)."],
  [/reference_required/, "Enter the bank or provider reference for the transfer."],
  [/wrong_state/, "That is not possible in the current state."],
  [/bad_mode/, "Choose how the money was sent."],
  [/reason_required/, "Please give a short reason."],
  [/effective_date_in_past/, "The effective date cannot be in the past."],
  [/bad_rate/, "The rate must be between 0% and 30%."],
  [/bad_category/, "Choose a category from the list."],
  [/shop_not_found/, "That shop was not found."],
  [/order_no_longer_eligible/, "An order in this settlement is no longer payable (refunded or already settled). Mark this settlement failed and create a new one."],
  [/order_not_found/, "That order was not found."],
];
export function adminError(e: unknown): string {
  const m = (e as Error).message ?? "";
  for (const [re, msg] of MESSAGES) if (re.test(m)) return msg;
  return "Something went wrong. Nothing was changed.";
}

export async function call<T>(ctx: AdminCtx, fnName: string, ...args: unknown[]): Promise<T> {
  const r = await withUser(ctx.pool, ctx.claims, (c) => c.query(`select ${fnName}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args));
  return r.rows[0].r as T;
}
export async function rows<T>(ctx: AdminCtx, sql: string, args: unknown[] = []): Promise<T[]> {
  return (await withUser(ctx.pool, ctx.claims, (c) => c.query(sql, args))).rows as T[];
}

export interface Overview {
  as_of: string; gmv: number; commission: number; refunded: number; orders: Record<string, number>; customers: number; sellers: Record<string, number>;
  series: { day: string; gmv: number; orders: number }[]; top_sellers: { id: string; name: string; gmv: number; orders: number }[];
  stock_alerts: number; exceptions: number; pending_shops: number; pending_products: number; pending_reels: number; open_settlements: { count: number; amount: number };
}
export interface OrderRow { id: string; group_id: string; created_at: string; status: string; settled: boolean; vendor_id: string; vendor: string; customer_name: string | null; city: string | null; pay_status: string; gross: number; commission: number; payout: number; refunded: number; items: string | null; shipment: { carrier: string; tracking: string; status: string } | null; flags: string[] }
export interface OrdersPage { total: number; rows: OrderRow[] }
export interface Reconciliation { as_of: string; checks: { check: string; bad: number }[] }
export interface LedgerOverview { difference: number; entries: number; accounts: { account: string; debit: number; credit: number }[]; by_type: { type: string; entries: number; amount: number }[] }
export interface LedgerRow { id: number; event_id: string; event_type: string; account: string; debit: number; credit: number; order_id: string | null; vendor_id: string | null; vendor: string | null; memo: string | null; at: string }
export interface SellerRow { id: string; name: string; city: string | null; status: string; created_at: string; owner_email: string | null; live_products: number; orders: number; gmv: number; commission: number; refunded: number; cancelled_or_refunded: number; exceptions: number; payable: number; open_settlements: number; approvals: { action: string; at: string }[] }
export interface Candidate { id: string; name: string; status: string; eligible: number; eligible_orders: number; owed: number; paid: number }
export interface SettlementRow { id: string; shop: string; vendor_id: string; amount: number; order_count: number; status: string; mode: string | null; provider_ref: string | null; failure_reason: string | null; created_at: string; requested_by: string; approved_by: string | null }
export interface RuleRow { id: number; scope: string; vendor: string | null; category: string | null; bps: number; effective_from: string; in_force: boolean; note: string | null; created_at: string }

export const FLAG_LABEL: Record<string, string> = { unaccepted_24h: "Not accepted in 24 h", stalled_72h: "Stalled over 72 h", shipping_issue: "Delivery problem", late_delivery: "Over 10 days in transit" };

export const settlements = (ctx: AdminCtx, status?: string) => rows<SettlementRow>(ctx,
  `select s.id, v.name as shop, s.vendor_id, s.amount_paise::float8 as amount, s.order_count, s.status::text as status, s.mode, s.provider_ref, s.failure_reason, s.created_at, s.requested_by::text, s.approved_by::text
     from settlements s join vendors v on v.id = s.vendor_id where ($1::text is null or s.status::text = $1) order by s.created_at desc limit 100`, [status ?? null]);
export const rules = (ctx: AdminCtx) => rows<RuleRow>(ctx,
  `select r.id, r.scope, v.name as vendor, r.category, r.bps, r.effective_from, (r.effective_from <= now()) as in_force, r.note, r.created_at from commission_rules r left join vendors v on v.id = r.vendor_id order by r.created_at desc, r.id desc limit 200`);
export const financeSettings = async (ctx: AdminCtx) => (await rows<{ hold_days: number; payout_four_eyes: boolean }>(ctx, "select hold_days, payout_four_eyes from finance_settings"))[0];
export const shopOptions = (ctx: AdminCtx) => rows<{ id: string; name: string }>(ctx, "select id, name from vendors order by name");
export const categoryOptions = (ctx: AdminCtx) => rows<{ slug: string; name: string }>(ctx, "select slug, name from categories where status = 'active' order by name");
