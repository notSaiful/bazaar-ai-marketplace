import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { authMode } from "@/lib/auth/config";
import { adminCtx, call, FLAG_LABEL } from "@/modules/admin/pg";
import { formatINRExact } from "@/lib/money";
import { Badge, Card, PageHeader, StatusPill } from "@/components/ui";
import { RevealContact } from "@/components/admin/reveal-contact";

export const metadata = { title: "Order" };
const when = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Detail {
  order: { id: string; status: string; created_at: string; settled: boolean; gross: number; refunded: number; commission: number; payout: number; flags: string[] };
  group: { id: string; status: string; total: number; customer_name: string | null; city: string | null; pincode: string | null; phone_masked: string; source: string; created_at: string };
  siblings: { id: string; vendor: string; status: string; gross: number }[];
  vendor: { id: string; name: string; city: string | null; status: string };
  items: { title: string; sku: string | null; variant: string | null; qty: number; unit: number; line: number; commission_bps: number; commission: number }[];
  events: { status: string; note: string | null; at: string }[];
  shipments: { carrier: string; tracking: string; status: string; attempts: number; events: { status: string; note: string | null; location: string | null; at: string }[] }[];
  payments: { id: string; amount: number; status: string; at: string }[];
  ledger: { event: string; type: string; account: string; debit: number; credit: number; memo: string | null; at: string }[];
  settlements: { id: string; status: string; amount: number; ref: string | null }[];
  admin_actions: { action: string; at: string }[];
}

/** One seller order seen end to end: customer checkout, items with the commission rate snapshotted at purchase, payment, fulfilment, shipment, ledger, settlement and every administrator action. */
export default async function AdminOrderDetail({ params }: { params: Promise<{ id: string }> }) {
  if (authMode() !== "supabase") redirect("/admin/orders");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const ctx = await adminCtx(`/admin/orders/${id}`);
  let d: Detail;
  try { d = await call<Detail>(ctx, "admin_order_detail", id); } catch { notFound(); }
  const o = d.order;
  return (
    <div className="space-y-8">
      <p className="text-sm"><Link href="/admin/orders" className="font-semibold underline-offset-4 hover:underline">All orders</Link></p>
      <PageHeader title={`Order #${o.id.slice(0, 8)}`} sub={`${d.vendor.name} · placed ${when(o.created_at)} · checkout ${d.group.id.slice(0, 8)} (${d.group.source})`} action={<StatusPill status={o.status} />} />
      {o.flags.length > 0 && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border-2 border-bad p-3 text-sm"><span className="font-semibold text-bad">Needs attention:</span>{o.flags.map((f) => <Badge key={f} tone="bad">{FLAG_LABEL[f] ?? f}</Badge>)}</div>}

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Money">
        {[["Order total", o.gross], ["Platform commission", o.commission], ["Seller payout", o.payout], ["Refunded", o.refunded]].map(([k, v]) => <div key={k as string} className="rounded-xl border-2 border-ink bg-surface p-4"><p className="text-xs font-semibold text-muted">{k as string}</p><p className="mt-1 font-display text-2xl tabular-nums">{formatINRExact(v as number)}</p></div>)}
      </section>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          <Card className="overflow-x-auto"><h2 className="px-4 pt-4 font-display text-xl">Items</h2>
            <table className="mt-2 w-full min-w-[520px] text-sm"><thead><tr className="border-b border-line text-left text-xs text-muted"><th className="px-4 py-2">Item</th><th className="px-4 py-2 text-right">Qty</th><th className="px-4 py-2 text-right">Line total</th><th className="px-4 py-2 text-right">Rate at purchase</th><th className="px-4 py-2 text-right">Commission</th></tr></thead>
              <tbody className="divide-y divide-line">{d.items.map((i, n) => <tr key={n}><td className="px-4 py-2.5">{i.title}{i.sku && <div className="font-mono text-xs text-muted">{i.sku}</div>}</td><td className="px-4 py-2.5 text-right tabular-nums">{i.qty}</td><td className="px-4 py-2.5 text-right tabular-nums">{formatINRExact(i.line)}</td><td className="px-4 py-2.5 text-right tabular-nums">{(i.commission_bps / 100).toFixed(2)}%</td><td className="px-4 py-2.5 text-right tabular-nums">{formatINRExact(i.commission)}</td></tr>)}</tbody></table>
            <p className="px-4 pb-3 pt-2 text-xs text-muted">The rate is fixed when the customer buys. Later changes to commission rules never alter it.</p>
          </Card>

          <Card className="p-4"><h2 className="font-display text-xl">Fulfilment and shipment</h2>
            <ol className="mt-3 space-y-2 text-sm" aria-label="Order events">{d.events.map((e, n) => <li key={n} className="flex gap-3"><span className="w-36 shrink-0 text-xs tabular-nums text-muted">{when(e.at)}</span><span><span className="font-semibold capitalize">{e.status.replace("_", " ")}</span>{e.note ? ` · ${e.note}` : ""}</span></li>)}</ol>
            {d.shipments.map((s, n) => <div key={n} className="mt-4 rounded-lg bg-surface2 p-3 text-sm"><p className="font-semibold">{s.carrier} · <span className="font-mono">{s.tracking}</span> · <span className="capitalize">{s.status.replace(/_/g, " ")}</span>{s.attempts > 0 ? ` · ${s.attempts} attempt${s.attempts === 1 ? "" : "s"}` : ""}</p>
              <ol className="mt-2 space-y-1 text-xs text-muted">{s.events.map((e, k) => <li key={k}>{when(e.at)} · <span className="capitalize">{e.status.replace(/_/g, " ")}</span>{e.note ? ` · ${e.note}` : ""}{e.location ? ` · ${e.location}` : ""}</li>)}</ol></div>)}
            {!d.shipments.length && <p className="mt-3 text-sm text-muted">No shipment has been booked yet.</p>}
          </Card>

          <Card className="overflow-x-auto"><h2 className="px-4 pt-4 font-display text-xl">Ledger entries</h2>
            <table className="mt-2 w-full min-w-[560px] text-sm"><thead><tr className="border-b border-line text-left text-xs text-muted"><th className="px-4 py-2">When</th><th className="px-4 py-2">Type</th><th className="px-4 py-2">Account</th><th className="px-4 py-2 text-right">Debit</th><th className="px-4 py-2 text-right">Credit</th></tr></thead>
              <tbody className="divide-y divide-line">{d.ledger.map((l, n) => <tr key={n}><td className="px-4 py-2 text-xs text-muted">{when(l.at)}</td><td className="px-4 py-2 capitalize">{l.type.replace("_", " ")}</td><td className="px-4 py-2 font-mono text-xs">{l.account.startsWith("seller_payable") ? "seller_payable" : l.account}</td><td className="px-4 py-2 text-right tabular-nums">{l.debit ? formatINRExact(l.debit) : ""}</td><td className="px-4 py-2 text-right tabular-nums">{l.credit ? formatINRExact(l.credit) : ""}</td></tr>)}</tbody></table>
            {!d.ledger.length && <p className="px-4 pb-4 text-sm text-muted">Nothing is booked until payment is captured.</p>}
          </Card>
        </div>

        <aside className="space-y-6">
          <Card className="space-y-3 p-4"><h2 className="font-display text-xl">Customer</h2>
            <p className="text-sm"><span className="font-semibold">{d.group.customer_name || "Customer"}</span>, {d.group.city} {d.group.pincode}</p>
            <RevealContact order={o.id} masked={d.group.phone_masked} />
          </Card>
          <Card className="space-y-1 p-4 text-sm"><h2 className="font-display text-xl">Shop</h2>
            <p><Link href={`/admin/orders?shop=${d.vendor.id}`} className="font-semibold hover:underline">{d.vendor.name}</Link> · {d.vendor.city}</p><p className="text-muted">Shop is {d.vendor.status}</p>
          </Card>
          <Card className="space-y-2 p-4 text-sm"><h2 className="font-display text-xl">Payment</h2>
            <p>Checkout {d.group.status}: {formatINRExact(d.group.total)} across {d.siblings.length + 1} seller order{d.siblings.length ? "s" : ""}.</p>
            {d.payments.map((p) => <p key={p.id} className="text-xs text-muted"><span className="font-mono">{p.id}</span> · {formatINRExact(p.amount)} · {p.status} · {when(p.at)}</p>)}
            {d.siblings.length > 0 && <div><p className="mt-2 text-xs font-semibold text-muted">Other seller orders in this checkout</p><ul className="mt-1 space-y-1">{d.siblings.map((s) => <li key={s.id}><Link href={`/admin/orders/${s.id}`} className="flex justify-between gap-2 hover:underline"><span>{s.vendor}</span><span className="tabular-nums">{formatINRExact(s.gross)} · <span className="capitalize">{s.status}</span></span></Link></li>)}</ul></div>}
          </Card>
          <Card className="space-y-2 p-4 text-sm"><h2 className="font-display text-xl">Settlement</h2>
            {d.settlements.length ? d.settlements.map((s) => <p key={s.id}><span className="capitalize">{s.status.replace("_", " ")}</span> · {formatINRExact(s.amount)}{s.ref ? ` · ref ${s.ref}` : ""}</p>) : <p className="text-muted">{o.settled ? "Settled." : "Not in a settlement yet."}</p>}
          </Card>
          <Card className="space-y-2 p-4 text-sm"><h2 className="font-display text-xl">Administrator actions</h2>
            {d.admin_actions.length ? <ul className="space-y-1">{d.admin_actions.map((a, n) => <li key={n} className="text-xs"><span className="text-muted">{when(a.at)}</span> · {a.action.replace(/_/g, " ").replace(/:/, ": ")}</li>)}</ul> : <p className="text-muted">None recorded for this order.</p>}
          </Card>
        </aside>
      </div>
    </div>
  );
}
