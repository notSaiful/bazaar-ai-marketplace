/** Commerce port over the existing in-memory store (the demo adapter). Behaviour is exactly the old store's. */
import * as S from "../store";
import type { CheckoutOk, CommerceCheckoutInput, CommerceError, CommerceOrder, CommerceSnapshot, CommerceStore } from "./port";
import type { Order, OrderGroup } from "../types";

const order = (o: Order): CommerceOrder => ({ id: o.id, groupId: o.groupId, sellerId: o.sellerId, status: o.status, gross: o.gross, commission: o.commission, payout: o.payout, refunded: o.refunded });
const group = (g: OrderGroup) => ({ id: g.id, total: g.total, status: g.status });
/** The store reports failure as `{ error }`; success shapes vary. */
const fail = (r: object): string | undefined => ("error" in r && typeof (r as { error?: unknown }).error === "string" ? (r as { error: string }).error : undefined);
const seen = new Map<string, CheckoutOk>(); // idempotency for retried checkouts

export function memoryCommerce(): CommerceStore {
  return {
    kind: "memory",
    async createCheckout(i: CommerceCheckoutInput) {
      if (i.idempotencyKey && seen.has(i.idempotencyKey)) return { ...seen.get(i.idempotencyKey)!, replayed: true };
      const r = S.createCheckout({ customerId: i.buyerId ?? "guest", customerName: i.customerName, phone: i.phone, address: i.address, city: i.city, pincode: i.pincode, lines: i.lines, source: i.source });
      if ("error" in r) return { error: r.error };
      const ok: CheckoutOk = { group: group(r.group), orders: r.orders.map(order) };
      if (i.idempotencyKey) seen.set(i.idempotencyKey, ok);
      return ok;
    },
    async capturePayment(groupId, paymentId) {
      const r = S.capturePayment(groupId, paymentId);
      const e = fail(r);
      return e !== undefined ? { error: e } : "duplicate" in r ? { ok: true as const, duplicate: true } : { ok: true as const };
    },
    async failPayment(groupId) { const e = fail(S.failPayment(groupId)); return e !== undefined ? { error: e } : { ok: true as const }; },
    async advanceOrder(orderId, to, sellerId = null) { const e = fail(S.advanceOrder(orderId, to, sellerId)); return e !== undefined ? { error: e } : { ok: true as const }; },
    async refundOrder(orderId, actor) { const e = fail(S.refundOrder(orderId, actor)); return e !== undefined ? { error: e } : { ok: true as const }; },
    async snapshot(): Promise<CommerceSnapshot> {
      const d = S.db();
      return {
        stock: Object.fromEntries(d.products.map((p) => [p.id, p.stock])),
        groups: d.groups.map(group),
        orders: d.orders.map(order),
        ledger: d.ledger.map((e) => ({ account: e.account, debit: e.debit, credit: e.credit, orderId: e.orderId ?? null, eventType: e.eventType })),
        reconciliationDiff: S.reconciliation().diff,
      };
    },
  };
}
export type { CommerceError };
