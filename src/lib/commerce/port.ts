/**
 * The commerce core behind one interface, so the money path can move from the in-memory store to PostgreSQL in phases.
 * Both adapters must give identical results for the same scenarios (see scripts/commerce-parity.ts).
 * Ids are each adapter's native ids (strings in memory, uuids in Postgres); amounts are integer paise.
 */
import type { OrderStatus } from "../types";
import type { Paise } from "../money";

export interface CommerceCheckoutInput {
  /** Authenticated buyer (uuid in Postgres); null/undefined for a guest. */
  buyerId?: string | null;
  customerName: string;
  phone: string;
  address: string;
  city: string;
  pincode: string;
  lines: { productId: string; variantId?: string; qty: number }[];
  source?: "web" | "assistant" | "agent";
  /** A retried request with the same key returns the first result instead of creating a second order. */
  idempotencyKey?: string;
  /** One coupon per checkout (real accounts). Validated, allocated and reserved inside the same database transaction. */
  couponCode?: string;
}
export interface CommerceOrder {
  id: string;
  groupId: string;
  sellerId: string;
  status: OrderStatus;
  gross: Paise;
  commission: Paise;
  payout: Paise;
  refunded: Paise;
}
export interface CommerceGroup { id: string; total: Paise; status: string; discount?: Paise }
export interface CommerceError { error: string }
export interface CheckoutOk { group: CommerceGroup; orders: CommerceOrder[]; replayed?: boolean }

/** A neutral picture of everything money-related, used to compare adapters and to assert invariants. */
export interface CommerceSnapshot {
  stock: Record<string, number>;
  groups: CommerceGroup[];
  orders: CommerceOrder[];
  ledger: { account: string; debit: Paise; credit: Paise; orderId: string | null; eventType: string }[];
  /** debits minus credits over the whole ledger; must be 0. */
  reconciliationDiff: number;
}

export interface CommerceStore {
  readonly kind: "memory" | "postgres";
  createCheckout(input: CommerceCheckoutInput): Promise<CheckoutOk | CommerceError>;
  capturePayment(groupId: string, paymentId: string): Promise<{ ok: true; duplicate?: boolean } | CommerceError>;
  failPayment(groupId: string): Promise<{ ok: true } | CommerceError>;
  advanceOrder(orderId: string, to: OrderStatus, sellerId?: string | null): Promise<{ ok: true } | CommerceError>;
  refundOrder(orderId: string, actor: string): Promise<{ ok: true } | CommerceError>;
  snapshot(): Promise<CommerceSnapshot>;
}

export const isError = <T extends object>(r: T | CommerceError): r is CommerceError => "error" in r;
