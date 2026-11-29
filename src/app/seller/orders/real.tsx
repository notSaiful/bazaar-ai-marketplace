import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { sellerOrderList, TABS, type TabKey } from "@/modules/fulfilment/pg";
import { Card, EmptyState, PageHeader, StatusPill, btn } from "@/components/ui";
import { Flash } from "@/components/flash";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";
import { fulfilAction } from "./actions";

const when = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
const EMPTY: Record<TabKey, [string, string]> = {
  new: ["No new orders", "Paid orders appear here the moment a customer pays. You will see them before anything else."],
  todo: ["Nothing to pack", "Orders you have accepted wait here until they are packed and handed to a courier."],
  shipped: ["Nothing on the way", "Parcels you have shipped show here until they are delivered."],
  done: ["No delivered orders yet", "Delivered orders are kept here as your history."],
  closed: ["Nothing cancelled or returned", "Cancelled, rejected and returned orders are listed here, with the refund already recorded."],
};

/** Seller orders for a signed-in shop member (real accounts). The list comes from one database function that hides unpaid checkouts and the buyer's address. */
export async function RealSellerOrders({ sp }: { sp: Record<string, string> }) {
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect("/login?next=/seller/orders");
  const tab = (TABS.some((t) => t.key === sp.tab) ? sp.tab : "new") as TabKey;
  const { rows, counts } = await sellerOrderList(pool, a.claims, tab);
  return (
    <div className="space-y-6">
      <PageHeader title="Orders" sub="Accept, pack and ship. Each step tells the customer." />
      <Flash sp={sp} />
      <nav aria-label="Order status" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link key={t.key} href={`/seller/orders?tab=${t.key}`} aria-current={tab === t.key ? "page" : undefined}
            className={cn("inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm transition", tab === t.key ? "border-accent text-accent" : "border-line text-muted hover:text-fg")}>
            {t.label}
            <span className={cn("rounded-full px-1.5 text-xs tabular-nums", t.key === "new" && counts.new > 0 ? "bg-accent text-white" : "bg-surface2")}>{counts[t.key]}</span>
          </Link>))}
      </nav>
      {!rows.length ? <EmptyState emoji="📭" title={EMPTY[tab][0]} hint={EMPTY[tab][1]} /> : (
        <ul className="space-y-3">
          {rows.map((o) => (
            <li key={o.order_id}>
              <Card className="space-y-3 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <Link href={`/seller/orders/${o.order_id}`} className="block font-medium hover:text-accent">{o.items}</Link>
                    <div className="text-sm text-muted">#{o.order_id.slice(0, 8)} · {when(o.created_at)} · {o.customer || "Customer"}{o.city ? `, ${o.city}` : ""}</div>
                    {o.tracking_number && <div className="text-sm text-muted">{o.carrier} · <span className="font-mono">{o.tracking_number}</span>{o.shipment_status === "failed_attempt" && <span className="text-warn"> · delivery attempt failed ({o.attempts})</span>}{o.shipment_status === "returning" && <span className="text-warn"> · returning to you</span>}</div>}
                  </div>
                  <div className="flex items-center gap-3"><span className="text-sm font-medium tabular-nums">{formatINR(o.gross)}</span><StatusPill status={o.status} /></div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {o.status === "placed" && <form action={fulfilAction}><input type="hidden" name="order" value={o.order_id} /><input type="hidden" name="action" value="accept" /><input type="hidden" name="tab" value={tab} /><button className={btn("primary", "sm")}>Accept order</button></form>}
                  {o.status === "accepted" && <form action={fulfilAction}><input type="hidden" name="order" value={o.order_id} /><input type="hidden" name="action" value="pack" /><input type="hidden" name="tab" value={tab} /><button className={btn("primary", "sm")}>Mark packed</button></form>}
                  <Link href={`/seller/orders/${o.order_id}`} className={btn(["packed", "shipped"].includes(o.status) ? "primary" : "outline", "sm")}>
                    {o.status === "packed" ? "Add tracking & ship" : o.status === "shipped" ? "Update tracking" : o.status === "placed" ? "Review or reject" : "Open"}
                  </Link>
                </div>
              </Card>
            </li>))}
        </ul>)}
    </div>
  );
}
