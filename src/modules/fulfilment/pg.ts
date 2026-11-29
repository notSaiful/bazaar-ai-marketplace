/**
 * Seller fulfilment on PostgreSQL. Every state change is a database function that checks shop membership and the allowed
 * transition (supabase/migrations/0014_fulfilment.sql); this module only validates input shape, calls it as the signed-in user
 * (so RLS and grants apply) and turns database errors into plain language. Nothing here decides who may do what.
 */
import type pg from "pg";
import { withUser, type UserClaims } from "@/lib/db-user";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type SellerAction = "accept" | "pack" | "reject" | "ship" | "track" | "deliver" | "returned";
export type FulfilResult = { ok: true; message: string } | { ok: false; error: string };
export interface FulfilInput { order: string; reason?: string; carrier?: string; tracking?: string; status?: string; note?: string; location?: string }

/** node-postgres returns timestamptz as Date objects; the rest of the app (and the declared types) use ISO strings. */
const iso = (d: Date | string) => new Date(d).toISOString();

const STATUS_WORD: Record<string, string> = { placed: "new", accepted: "accepted", packed: "packed", shipped: "shipped", delivered: "delivered", cancelled: "cancelled", refunded: "refunded" };

/** Database error -> sentence a shop owner understands. Unknown errors are not echoed (they may carry internals). */
export function friendlyError(raw: string): string {
  const t = /invalid_transition:(\w+) -> (\w+)/.exec(raw);
  if (t) return `This order is ${STATUS_WORD[t[1]] ?? t[1]}, so it cannot be moved to ${STATUS_WORD[t[2]] ?? t[2]}. Refresh to see the latest state.`;
  if (/order_not_found/.test(raw)) return "That order was not found in your shop.";
  if (/sign_in_required|permission denied/.test(raw)) return "Please sign in again.";
  if (/reason_required/.test(raw)) return "Please give a short reason.";
  if (/carrier_required/.test(raw)) return "Enter the courier name.";
  if (/tracking_invalid/.test(raw)) return "The tracking number should be 4 to 40 letters, digits or dashes.";
  if (/tracking_already_used/.test(raw)) return "That tracking number is already used for another parcel.";
  if (/shipment_not_active/.test(raw)) return "This parcel is not in transit.";
  if (/shipment_is_returning/.test(raw)) return "This parcel is on its way back, so it cannot be marked delivered.";
  if (/return_requires_failed_delivery/.test(raw)) return "Record a failed delivery first; a return only follows one.";
  if (/invalid_shipment_transition/.test(raw)) return "A returning parcel can only get return updates.";
  if (/invalid_shipment_status/.test(raw)) return "Choose a valid tracking status.";
  return "Something went wrong. Nothing was changed; please try again.";
}

const OK: Record<SellerAction, string> = {
  accept: "Order accepted. Pack it when you are ready.",
  pack: "Marked as packed. Add the courier and tracking number when you hand it over.",
  reject: "Order cancelled. The customer is refunded and the items are back in stock.",
  ship: "Marked as shipped. The customer can now follow the tracking number.",
  track: "Tracking updated. The customer has been told where applicable.",
  deliver: "Marked as delivered.",
  returned: "Return recorded. The customer is refunded.",
};

export async function sellerFulfil(pool: pg.Pool, claims: UserClaims, action: SellerAction, i: FulfilInput): Promise<FulfilResult> {
  if (!UUID.test(i.order)) return { ok: false, error: "That order was not found in your shop." };
  const text = (v: string | undefined, max: number) => (v ?? "").trim().slice(0, max);
  const run = (sql: string, args: unknown[]) => withUser(pool, claims, (c) => c.query(sql, args));
  try {
    switch (action) {
      case "accept": await run("select seller_accept_order($1::uuid)", [i.order]); break;
      case "pack": await run("select seller_pack_order($1::uuid)", [i.order]); break;
      case "reject": await run("select seller_reject_order($1::uuid, $2)", [i.order, text(i.reason, 200)]); break;
      case "ship": await run("select seller_ship_order($1::uuid, $2, $3)", [i.order, text(i.carrier, 40), text(i.tracking, 40)]); break;
      case "track": await run("select seller_shipment_event($1::uuid, $2, $3, $4)", [i.order, text(i.status, 20), text(i.note, 300) || null, text(i.location, 120) || null]); break;
      case "deliver": await run("select seller_mark_delivered($1::uuid)", [i.order]); break;
      case "returned": await run("select seller_mark_returned($1::uuid)", [i.order]); break;
      default: return { ok: false, error: "Unknown action." };
    }
    return { ok: true, message: OK[action] };
  } catch (e) { return { ok: false, error: friendlyError((e as Error).message) }; }
}

/* ------------------------------------------------------------------ reads (always as the signed-in user) */
export const TABS = [
  { key: "new", label: "New", statuses: ["placed"] },
  { key: "todo", label: "To pack & ship", statuses: ["accepted", "packed"] },
  { key: "shipped", label: "On the way", statuses: ["shipped"] },
  { key: "done", label: "Delivered", statuses: ["delivered"] },
  { key: "closed", label: "Cancelled & returned", statuses: ["cancelled", "refunded"] },
] as const;
export type TabKey = (typeof TABS)[number]["key"];

export interface OrderRow { order_id: string; shop: string; status: string; created_at: string; gross: number; customer: string; city: string | null; items: string; carrier: string | null; tracking_number: string | null; attempts: number | null; shipment_status: string | null }

export async function sellerOrderList(pool: pg.Pool, claims: UserClaims, tab: TabKey) {
  const statuses = TABS.find((t) => t.key === tab)?.statuses ?? TABS[0].statuses;
  return withUser(pool, claims, async (c) => {
    const rows = ((await c.query("select order_id, shop, status, created_at, gross_paise::float8 as gross, customer, city, items, carrier, tracking_number, attempts, shipment_status from seller_orders_overview($1::text[], 100)", [statuses])).rows as OrderRow[]).map((r) => ({ ...r, created_at: iso(r.created_at) }));
    const counts: Record<string, number> = {};
    for (const r of (await c.query("select status::text as s, n::int as n from seller_order_counts()")).rows) counts[r.s] = r.n;
    return { rows, counts: Object.fromEntries(TABS.map((t) => [t.key, t.statuses.reduce((n, s) => n + (counts[s] ?? 0), 0)])) as Record<TabKey, number> };
  });
}

export async function sellerOrderDetail(pool: pg.Pool, claims: UserClaims, id: string) {
  if (!UUID.test(id)) return null;
  return withUser(pool, claims, async (c) => {
    const head0 = (await c.query("select order_id, shop, status, created_at, gross_paise::float8 as gross, customer, city, carrier, tracking_number, attempts, shipment_status from seller_orders_overview(null, 1, $1::uuid)", [id])).rows[0];
    if (!head0) return null;
    const head = { ...head0, created_at: iso(head0.created_at) };   // someone else's order, an unpaid one and a missing one look identical
    const shipping = (await c.query("select seller_order_shipping($1::uuid) as s", [id])).rows[0].s as { name: string; city: string; pincode: string; address?: string; phone?: string };
    const items = (await c.query("select title, qty, unit_price_paise::float8 as unit, line_total_paise::float8 as line from order_items where order_id = $1::uuid order by title", [id])).rows as { title: string; qty: number; unit: number; line: number }[];
    const money = (await c.query("select commission_paise::float8 as commission, payout_paise::float8 as payout from order_settlements where order_id = $1::uuid", [id])).rows[0] as { commission: number; payout: number } | undefined;
    const refunded = Number((await c.query("select refunded_paise::float8 as r from orders where id = $1::uuid", [id])).rows[0]?.r ?? 0);
    const events = ((await c.query("select status, note, at from order_events where order_id = $1::uuid and status <> 'pending_payment' order by id", [id])).rows as { status: string; note: string | null; at: Date }[]).map((e) => ({ ...e, at: iso(e.at) }));
    const shipment = (await c.query("select id from shipments where order_id = $1::uuid", [id])).rows[0] as { id: string } | undefined;
    const track = shipment ? ((await c.query("select status, note, location, at from shipment_events where shipment_id = $1::uuid order by id", [shipment.id])).rows as { status: string; note: string | null; location: string | null; at: Date }[]).map((e) => ({ ...e, at: iso(e.at) })) : [];
    return { head: head as OrderRow & { attempts: number | null }, shipping, items, money, refunded, events, track };
  });
}
