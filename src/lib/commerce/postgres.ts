/**
 * Commerce port over PostgreSQL. Every money-changing step is one SQL function (create_checkout, capture_payment,
 * advance_order_server, refund_order, release_group), so each is atomic in the database and the same code works over
 * PGlite in tests and a real Postgres in production. Server-side only: it needs a role that may execute those functions.
 */
import { checkPincode } from "../delivery";
import type { CheckoutOk, CommerceCheckoutInput, CommerceOrder, CommerceSnapshot, CommerceStore } from "./port";
import type { OrderStatus } from "../types";

/** The one thing the adapter needs from a database driver. */
export interface Sql { query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]> }

const num = (v: unknown) => Number(v);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Maps the stable error codes raised by the SQL functions to the messages users see. */
export function friendlyError(raw: string): string {
  if (raw.includes("cart_empty")) return "Cart is empty";
  if (raw.includes("name_and_address_required")) return "Name and address are required";
  if (raw.includes("group_not_found")) return "Order group not found";
  if (raw.includes("group_not_payable")) return `Order group is ${/group_not_payable:(\w+)/.exec(raw)?.[1] ?? "closed"}; payment cannot be applied`;
  if (raw.includes("order_not_found")) return "Order not found";
  if (raw.includes("not_your_order")) return "Not your order";
  if (raw.includes("invalid_transition")) return `Invalid transition: ${/invalid_transition:([^\n]+)/.exec(raw)?.[1] ?? ""}`;
  if (raw.includes("coupon_min_order")) return `Spend at least ₹${(Number(/coupon_min_order:(\d+)/.exec(raw)?.[1] ?? 0) / 100).toLocaleString("en-IN")} on eligible items to use that coupon`;
  if (raw.includes("coupon_not_found")) return "That coupon code is not valid";
  if (raw.includes("coupon_inactive")) return "That coupon is not active";
  if (raw.includes("coupon_expired")) return "That coupon has expired";
  if (raw.includes("coupon_not_started")) return "That coupon has not started yet";
  if (raw.includes("coupon_exhausted")) return "That coupon has been fully used";
  if (raw.includes("coupon_user_limit")) return "You have already used that coupon the number of times allowed";
  if (raw.includes("coupon_not_applicable")) return "That coupon does not apply to anything in your basket";
  if (raw.includes("sign_in_required")) return "Sign in to use a coupon";
  if (raw.includes("not_refundable")) return "Cannot refund an order in this state";
  return raw;
}

export function postgresCommerce(sql: Sql): CommerceStore {
  const run = async <T>(fn: () => Promise<T>): Promise<T | { error: string }> => {
    try { return await fn(); } catch (e) { return { error: friendlyError(message(e)) }; }
  };
  return {
    kind: "postgres",
    async createCheckout(i: CommerceCheckoutInput) {
      const pc = checkPincode(i.pincode);
      if (!pc.ok) return { error: pc.reason! };
      return run(async (): Promise<CheckoutOk> => {
        const buyer = { buyer_id: i.buyerId ?? "", name: i.customerName, phone: i.phone, address: i.address, city: i.city, pincode: i.pincode, source: i.source ?? "web" };
        const lines = i.lines.map((l) => ({ product_id: l.productId, variant_id: l.variantId ?? null, qty: l.qty }));
        const [row] = await sql.query<{ r: { group_id: string; total: number; discount?: number; replayed?: boolean; orders: { id: string; vendor_id: string; gross: number; commission: number; payout: number }[] } }>(
          "select create_checkout($1::jsonb, $2::jsonb, $3::text, $4::text) as r", [JSON.stringify(buyer), JSON.stringify(lines), i.idempotencyKey ?? null, i.couponCode?.trim() || null]);
        const r = typeof row.r === "string" ? JSON.parse(row.r) : row.r;
        const orders: CommerceOrder[] = r.orders.map((o: { id: string; vendor_id: string; gross: number; commission: number; payout: number }) =>
          ({ id: o.id, groupId: r.group_id, sellerId: o.vendor_id, status: "pending_payment", gross: num(o.gross), commission: num(o.commission), payout: num(o.payout), refunded: 0 }));
        return { group: { id: r.group_id, total: num(r.total), status: "pending_payment", discount: num(r.discount ?? 0) }, orders, replayed: r.replayed };
      });
    },
    async capturePayment(groupId, paymentId) {
      return run(async () => {
        const [row] = await sql.query<{ ok: boolean }>("select capture_payment($1::uuid, $2::text, '{}'::jsonb) as ok", [groupId, paymentId]);
        return row.ok ? ({ ok: true } as const) : ({ ok: true, duplicate: true } as const);
      });
    },
    async failPayment(groupId) {
      return run(async () => {
        const g = await sql.query("select 1 from order_groups where id = $1::uuid", [groupId]);
        if (!g.length) throw new Error("group_not_found");
        await sql.query("select release_group($1::uuid, 'failed')", [groupId]);
        return { ok: true } as const;
      });
    },
    async advanceOrder(orderId, to, sellerId = null) {
      return run(async () => { await sql.query("select advance_order_server($1::uuid, $2::order_status, $3::uuid)", [orderId, to, sellerId]); return { ok: true } as const; });
    },
    async refundOrder(orderId) {
      return run(async () => { await sql.query("select refund_order($1::uuid)", [orderId]); return { ok: true } as const; });
    },
    async snapshot(): Promise<CommerceSnapshot> {
      const stock = await sql.query<{ id: string; stock: number }>("select id, stock from products");
      const groups = await sql.query<{ id: string; total_paise: number; status: string }>("select id, total_paise, status from order_groups");
      const orders = await sql.query<{ id: string; group_id: string; vendor_id: string; status: OrderStatus; gross_paise: number; commission_paise: number; payout_paise: number; refunded_paise: number }>(
        "select id, group_id, vendor_id, status, gross_paise, commission_paise, payout_paise, refunded_paise from orders");
      const ledger = await sql.query<{ account: string; debit_paise: number; credit_paise: number; order_id: string | null; event_type: string }>(
        "select account, debit_paise, credit_paise, order_id, event_type from ledger_entries");
      const [recon] = await sql.query<{ difference: number }>("select difference from ledger_reconciliation");
      return {
        stock: Object.fromEntries(stock.map((p) => [p.id, num(p.stock)])),
        groups: groups.map((g) => ({ id: g.id, total: num(g.total_paise), status: g.status })),
        orders: orders.map((o) => ({ id: o.id, groupId: o.group_id, sellerId: o.vendor_id, status: o.status, gross: num(o.gross_paise), commission: num(o.commission_paise), payout: num(o.payout_paise), refunded: num(o.refunded_paise) })),
        ledger: ledger.map((e) => ({ account: e.account, debit: num(e.debit_paise), credit: num(e.credit_paise), orderId: e.order_id, eventType: e.event_type })),
        reconciliationDiff: num(recon?.difference ?? 0),
      };
    },
  };
}
