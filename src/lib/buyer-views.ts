/**
 * Buyer-facing order view. Everything a customer may see about their own order is listed here explicitly
 * (a whitelist), so seller commission, payout, bank and tax fields can never reach a buyer through a page,
 * an API or a future refactor of the internal Order type. Evals assert the shape.
 */
import { db, getProduct, getSeller } from "./store";
import type { Paise } from "./money";
import type { OrderGroup, OrderStatus, TrackEvent } from "./types";

export interface BuyerOrderLine { productId: string; title: string; titleHi?: string; qty: number; unitPrice: Paise; lineTotal: Paise }
export interface BuyerSellerOrder {
  id: string;
  sellerName: string;
  sellerCity: string;
  status: OrderStatus;
  items: BuyerOrderLine[];
  subtotal: Paise;
  refunded: Paise;
  tracking: TrackEvent[];
}
export interface BuyerGroupView {
  id: string;
  createdAt: string;
  status: OrderGroup["status"];
  total: Paise;
  address: string;
  city: string;
  pincode: string;
  orders: BuyerSellerOrder[];
}

export interface Viewer { customerId: string; role: "customer" | "seller" | "admin" }

/** Returns the buyer's view of an order group, or null when it does not exist or the viewer may not see it. */
export function buyerGroupView(groupId: string, viewer: Viewer): BuyerGroupView | null {
  const d = db();
  const g = d.groups.find((x) => x.id === groupId);
  if (!g) return null;
  if (viewer.role !== "admin" && g.customerId !== viewer.customerId) return null; // same answer as "not found"
  return {
    id: g.id,
    createdAt: g.createdAt,
    status: g.status,
    total: g.total,
    address: g.address,
    city: g.city,
    pincode: g.pincode,
    orders: d.orders
      .filter((o) => o.groupId === g.id)
      .map((o) => {
        const s = getSeller(o.sellerId);
        return {
          id: o.id,
          sellerName: s?.name ?? "Seller",
          sellerCity: s?.city ?? "",
          status: o.status,
          items: o.items.map((i) => ({ productId: i.productId, title: i.title, titleHi: getProduct(i.productId)?.titleHi, qty: i.qty, unitPrice: i.unitPrice, lineTotal: i.lineTotal })),
          subtotal: o.gross,
          refunded: o.refunded,
          tracking: o.tracking.map((e) => ({ status: e.status, at: e.at, note: e.note })),
        };
      }),
  };
}
