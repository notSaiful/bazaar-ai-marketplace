import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { sellerOrderDetail } from "@/modules/fulfilment/pg";
import { Card, PageHeader, StatusPill, btn, inputCls } from "@/components/ui";
import { Flash } from "@/components/flash";
import { formatINR } from "@/lib/money";
import { fulfilAction } from "../actions";

export const metadata = { title: "Order" };
const when = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
const TRACK_LABEL: Record<string, string> = { in_transit: "In transit", out_for_delivery: "Out for delivery", failed_attempt: "Delivery attempt failed", returning: "Returning to you", delivered: "Delivered", returned: "Returned" };

const cap = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);
function Hidden({ order, action }: { order: string; action: string }) {
  return <><input type="hidden" name="order" value={order} /><input type="hidden" name="action" value={action} /><input type="hidden" name="back" value="detail" /></>;
}
function Reject({ order, label }: { order: string; label: string }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted hover:text-fg">{label}</summary>
      <form action={fulfilAction} className="mt-2 space-y-2 rounded-lg bg-surface2 p-3">
        <Hidden order={order} action="reject" />
        <p className="text-xs text-muted">The customer is refunded in full and the items go back on sale. They see your reason.</p>
        <label className="block text-xs text-muted">Reason<input name="reason" required minLength={3} maxLength={200} placeholder="e.g. Out of stock" className={`${inputCls} mt-1`} /></label>
        <button className={btn("danger", "sm")}>Cancel this order</button>
      </form>
    </details>);
}

export default async function SellerOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams;
  if (authMode() !== "supabase") notFound();
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=/seller/orders/${id}`);
  const d = await sellerOrderDetail(pool, a.claims, id);
  if (!d) notFound();   // another shop's order, an unpaid one and a missing one are indistinguishable
  const { head, shipping, items, money, refunded, events, track } = d;
  const s = head.status, sh = head.shipment_status;
  const moving = s === "shipped" && sh !== "returning";
  return (
    <div className="space-y-6">
      <Link href="/seller/orders" className="text-sm text-muted hover:text-fg">← All orders</Link>
      <PageHeader title={`Order ${id.slice(0, 8)}`} sub={`${when(head.created_at)} · ${head.shop}`} action={<StatusPill status={s} />} />
      <Flash sp={sp} />

      <Card className="space-y-4 p-5">
        <h2 className="text-base font-semibold">{s === "placed" ? "New order: accept it to start" : s === "accepted" ? "Pack it" : s === "packed" ? "Hand it to a courier" : s === "shipped" ? "On its way" : s === "delivered" ? "Delivered" : s === "cancelled" ? "Cancelled" : "Refunded"}</h2>
        {s === "placed" && <div className="space-y-3">
          <p className="text-sm text-muted">The customer has paid. Accept within 48 hours or the order is cancelled and refunded automatically.</p>
          <form action={fulfilAction}><Hidden order={id} action="accept" /><button className={btn("primary")}>Accept order</button></form>
          <Reject order={id} label="Reject this order" /></div>}
        {s === "accepted" && <div className="space-y-3">
          <form action={fulfilAction}><Hidden order={id} action="pack" /><button className={btn("primary")}>Mark as packed</button></form>
          <Reject order={id} label="Cannot fulfil it? Cancel with a refund" /></div>}
        {s === "packed" && <div className="space-y-3">
          <form action={fulfilAction} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Hidden order={id} action="ship" />
            <label className="text-sm"><span className="mb-1 block text-muted">Courier</span><input name="carrier" required minLength={2} maxLength={40} placeholder="Delhivery, Blue Dart, India Post…" className={inputCls} /></label>
            <label className="text-sm"><span className="mb-1 block text-muted">Tracking number</span><input name="tracking" required minLength={4} maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9\-]{3,39}" title="4 to 40 letters, digits or dashes" className={`${inputCls} font-mono`} /></label>
            <button className={btn("primary")}>Mark as shipped</button>
          </form>
          <p className="text-xs text-muted">Courier labels and booking arrive with the shipping integration. Until then, book the parcel with your courier and enter the number here; the customer sees it right away.</p>
          <Reject order={id} label="Cannot ship it? Cancel with a refund" /></div>}
        {s === "shipped" && <div className="space-y-4">
          <p className="text-sm text-muted">{head.carrier} · <span className="font-mono">{head.tracking_number}</span>{sh && ` · ${TRACK_LABEL[sh] ?? sh}`}</p>
          {moving && <form action={fulfilAction} className="grid gap-3 sm:grid-cols-[10rem_1fr_10rem_auto] sm:items-end">
            <Hidden order={id} action="track" />
            <label className="text-sm"><span className="mb-1 block text-muted">Update</span><select name="status" className={inputCls}><option value="in_transit">In transit</option><option value="out_for_delivery">Out for delivery</option><option value="failed_attempt">Delivery failed</option><option value="returning">Returning to me</option></select></label>
            <label className="text-sm"><span className="mb-1 block text-muted">Note (required if failed)</span><input name="note" maxLength={300} className={inputCls} /></label>
            <label className="text-sm"><span className="mb-1 block text-muted">Place</span><input name="location" maxLength={120} className={inputCls} /></label>
            <button className={btn("outline")}>Add update</button>
          </form>}
          <div className="flex flex-wrap gap-2">
            {moving && <form action={fulfilAction}><Hidden order={id} action="deliver" /><button className={btn("primary")}>Mark as delivered</button></form>}
            {(sh === "failed_attempt" || sh === "returning") && <form action={fulfilAction}><Hidden order={id} action="returned" /><button className={btn("danger")}>Parcel is back with me: refund the customer</button></form>}
          </div>
          {(sh === "failed_attempt" || sh === "returning") && <p className="text-xs text-muted">Returned goods are not put back on sale automatically; check them first and adjust your stock yourself.</p>}</div>}
        {s === "delivered" && <p className="text-sm text-muted">This order is complete. Returns and refund requests will appear here once the customer raises one.</p>}
        {(s === "cancelled" || s === "refunded") && <p className="text-sm text-muted">{refunded > 0 ? `The customer was refunded ${formatINR(refunded)}.` : "No money was taken or it was released."} Nothing more to do.</p>}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3 p-5">
          <h2 className="text-base font-semibold">Items</h2>
          <ul className="space-y-1 text-sm">{items.map((i, n) => <li key={n} className="flex justify-between gap-4"><span>{i.qty} × {i.title}</span><span className="tabular-nums">{formatINR(i.line)}</span></li>)}</ul>
          <div className="space-y-1 border-t border-line pt-3 text-sm tabular-nums">
            <div className="flex justify-between"><span className="text-muted">Order total</span><span>{formatINR(head.gross)}</span></div>
            {money && <><div className="flex justify-between"><span className="text-muted">Marketplace commission</span><span>−{formatINR(money.commission)}</span></div><div className="flex justify-between font-semibold"><span>Your payout</span><span>{formatINR(money.payout)}</span></div></>}
          </div>
        </Card>
        <Card className="space-y-2 p-5 text-sm">
          <h2 className="text-base font-semibold">Deliver to</h2>
          <div className="font-medium">{shipping.name}</div>
          {shipping.address ? <><div>{shipping.address}</div><div>{head.city} {shipping.pincode}</div>{shipping.phone && <div className="text-muted">Phone {shipping.phone}</div>}</> : <><div>{shipping.city} {shipping.pincode}</div>
            <p className="text-xs text-muted">{s === "placed" ? "The street address and phone number unlock when you accept the order." : "The street address and phone are shown only while an order is being fulfilled."}</p></>}
        </Card>
      </div>

      <Card className="space-y-3 p-5">
        <h2 className="text-base font-semibold">History</h2>
        <ol className="space-y-2 text-sm" aria-label="Order history">
          {[...events.map((e) => ({ at: e.at, label: cap(e.status.replace(/_/g, " ")), note: e.note })),
            // "delivered" and "returned" are already in the order timeline above; showing them twice only adds noise.
            ...track.filter((e) => !["delivered", "returned"].includes(e.status)).map((e) => ({ at: e.at, label: `Tracking: ${(TRACK_LABEL[e.status] ?? e.status).toLowerCase()}`, note: [e.note, e.location].filter(Boolean).join(" · ") }))]
            .sort((x, y) => x.at.localeCompare(y.at)).map((e, n) => <li key={n} className="flex gap-3"><span className="w-36 shrink-0 text-xs text-muted tabular-nums">{when(e.at)}</span><span><span className="font-medium">{e.label}</span>{e.note && <span className="text-muted"> · {e.note}</span>}</span></li>)}
        </ol>
      </Card>
    </div>
  );
}
