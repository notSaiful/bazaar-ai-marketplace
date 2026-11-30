import { notFound, redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";
import { Badge, Card, OrderProgress, PageHeader, StatusPill, Ticket, btn } from "@/components/ui";
import { formatINR } from "@/lib/money";
import { cancelCheckoutAction, cancelOrderAction } from "./actions";

export const metadata = { title: "Order" };
const STEPS = ["placed", "accepted", "packed", "shipped", "delivered"];
const when = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export default async function OrderDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; err?: string; paid?: string }> }) {
  const { id } = await params; const q = await searchParams; const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=/account/orders/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  // Only columns a buyer may read are selected, and RLS limits the rows to this user's own order.
  const data = await withUser(pool, a.claims, async (c) => {
    const g = (await c.query("select id, total_paise::float8 as total, status, created_at, address, city from order_groups where id = $1::uuid", [id])).rows[0];
    if (!g) return null;
    const orders = (await c.query("select o.id, o.vendor_id, o.status, o.gross_paise::float8 as gross, o.refunded_paise::float8 as refunded, v.name as shop from orders o join vendors v on v.id = o.vendor_id where o.group_id = $1::uuid order by v.name", [id])).rows as { id: string; vendor_id: string; status: string; gross: number; refunded: number; shop: string }[];
    const items = (await c.query("select i.order_id, i.title, i.qty, i.line_total_paise::float8 as line from order_items i join orders o on o.id = i.order_id where o.group_id = $1::uuid order by i.title", [id])).rows as { order_id: string; title: string; qty: number; line: number }[];
    const events = (await c.query("select e.order_id, e.status, e.note, e.at from order_events e join orders o on o.id = e.order_id where o.group_id = $1::uuid order by e.at, e.id", [id])).rows as { order_id: string; status: string; note: string | null; at: string }[];
    const master = (await c.query("select group_fulfilment($1::uuid) as s", [id])).rows[0].s as string | null;
    const ships = (await c.query("select s.id, s.order_id, s.carrier, s.tracking_number, s.status, s.attempts from shipments s join orders o on o.id = s.order_id where o.group_id = $1::uuid", [id])).rows as { id: string; order_id: string; carrier: string; tracking_number: string; status: string; attempts: number }[];
    const track = (await c.query("select e.shipment_id, e.status, e.note, e.location, e.at from shipment_events e join shipments s on s.id = e.shipment_id join orders o on o.id = s.order_id where o.group_id = $1::uuid order by e.id", [id])).rows as { shipment_id: string; status: string; note: string | null; location: string | null; at: string }[];
    const returnable = new Set<string>();
    for (const o of orders) if (o.status === "delivered" || o.status === "refunded") { const r = (await c.query("select customer_return_options($1::uuid) as r", [o.id])).rows[0].r as { eligible: boolean }; if (r.eligible) returnable.add(o.id); }
    const returns = (await c.query("select r.id, r.order_id, r.status::text as status from return_requests r join orders o on o.id = r.order_id where o.group_id = $1::uuid order by r.created_at", [id])).rows as { id: string; order_id: string; status: string }[];
    return { g, orders, items, events, master, ships, track, returnable, returns };
  });
  if (!data) notFound(); // someone else's order looks exactly like one that does not exist
  return (
    <div className="space-y-6">
      {(q.paid || q.msg) && <p role="status" className="pop field-sun rounded-xl border-2 border-ink px-4 py-3 text-sm font-semibold">{q.msg ?? "Payment received. Thank you! Each seller will now pack your items."}</p>}
      {q.err && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{q.err}</p>}
      <PageHeader title={`Order ${id.slice(0, 8)}`} sub={`${new Date(data.g.created_at).toLocaleDateString("en-IN", { dateStyle: "long" })} · ${data.g.address ?? ""}, ${data.g.city ?? ""}`} action={data.g.status === "paid" ? <StatusPill status={data.master ?? "placed"} /> : <Badge tone={data.g.status === "pending_payment" ? "warn" : "bad"}>{data.g.status === "pending_payment" ? "Awaiting payment" : "Payment failed"}</Badge>} />
      {data.g.status === "pending_payment" && (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"><span className="text-muted">Payment is pending; the items are held for you for a few minutes.</span>
          <span className="flex gap-2"><a href={`/pay/${id}`} className={btn("primary", "sm")}>Pay now</a><form action={cancelCheckoutAction}><input type="hidden" name="group" value={id} /><button className={btn("outline", "sm")}>Cancel checkout</button></form></span></Card>)}
      <div className="grid gap-4 lg:grid-cols-2">{data.orders.map((o) => (
        <Ticket key={o.id} maker={o.shop} title={o.shop} right={<StatusPill status={o.status} />}>
          {STEPS.includes(o.status) && <OrderProgress label={`Delivery route for ${o.shop}`} current={STEPS.indexOf(o.status)} steps={STEPS.map((k) => ({ key: k, label: k }))} />}
          <ul className="space-y-1 text-sm">{data.items.filter((i) => i.order_id === o.id).map((i, n) => <li key={n} className="flex justify-between"><span>{i.qty} × {i.title}</span><span className="tabular-nums">{formatINR(i.line)}</span></li>)}</ul>
          {data.ships.filter((x) => x.order_id === o.id).map((x) => (
            <div key={x.id} className="space-y-2 rounded-lg bg-surface2 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-muted">{x.carrier}</span><span className="font-mono text-xs">{x.tracking_number}</span></div>
              {x.status === "failed_attempt" && <p role="status" className="text-warn">The courier could not deliver ({x.attempts} {x.attempts === 1 ? "attempt" : "attempts"}). The seller has been told; the parcel is retried or returned to them, and you are refunded if it comes back.</p>}
              {x.status === "returning" && <p role="status" className="text-warn">The parcel is on its way back to the seller. You will be refunded when it arrives.</p>}
              <ol className="space-y-1 text-xs text-muted" aria-label={`Tracking for ${o.shop}`}>{data.track.filter((e) => e.shipment_id === x.id).map((e, n) => <li key={n} className="flex gap-2"><span className="w-28 shrink-0 tabular-nums">{when(e.at)}</span><span className="capitalize">{e.status.replace(/_/g, " ")}{e.note ? ` · ${e.note}` : ""}{e.location ? ` · ${e.location}` : ""}</span></li>)}</ol>
            </div>))}
          {data.returns.filter((r) => r.order_id === o.id).map((r) => <p key={r.id} className="text-sm"><a href={`/account/returns/${r.id}`} className="font-semibold underline">Return {r.id.slice(0, 8)}</a> <span className="text-muted">· {r.status.replace("_", " ")}</span></p>)}
          <span className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold"><a href={`/account/messages/new?shop=${o.vendor_id}&order=${o.id}`} className="underline">Message the shop</a><a href={`/account/support/new?order=${o.id}`} className="underline">Need help from Bazaar?</a></span>
          {data.returnable.has(o.id) && <a href={`/account/returns/new?order=${o.id}`} className={btn("outline", "sm")}>Return items</a>}
          {o.refunded > 0 && <p className="text-sm text-muted">Refund recorded: {formatINR(o.refunded)}. In test mode no real money moves.</p>}
          <ol className="space-y-1.5 border-t border-line pt-3 text-xs text-muted" aria-label={`Progress for ${o.shop}`}>{data.events.filter((e) => e.order_id === o.id).map((e, n) => <li key={n} className="flex gap-2"><span className="w-28 shrink-0 tabular-nums">{when(e.at)}</span><span><span className="capitalize text-fg">{e.status.replace("_", " ")}</span>{e.note ? ` · ${e.note}` : ""}</span></li>)}</ol>
          {["placed", "accepted"].includes(o.status) && (
            <details className="text-sm"><summary className="cursor-pointer text-muted hover:text-fg">Cancel this order</summary>
              <form action={cancelOrderAction} className="mt-2 space-y-2 rounded-lg bg-surface2 p-3"><p className="text-xs text-muted">You can cancel until the seller packs it. The refund is recorded straight away and the items go back on sale.</p>
                <input type="hidden" name="group" value={id} /><input type="hidden" name="order" value={o.id} /><button className={btn("danger", "sm")}>Yes, cancel and refund</button></form></details>)}
        </Ticket>))}</div>
      <p className="text-right font-display text-3xl tabular-nums">Total {formatINR(data.g.total)}</p>
    </div>
  );
}
