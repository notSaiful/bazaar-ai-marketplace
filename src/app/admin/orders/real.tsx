import Link from "next/link";
import { Download, Search } from "lucide-react";
import { adminCtx, call, FLAG_LABEL, shopOptions, type OrdersPage } from "@/modules/admin/pg";
import { formatINRExact } from "@/lib/money";
import { Badge, EmptyState, PageHeader, StatusPill, btn, inputCls } from "@/components/ui";
import { Chips, Pager, TD, TH, href } from "@/components/admin/list-ui";

const SIZE = 25;
const STATUSES = [["", "All paid"], ["placed", "New"], ["accepted", "Accepted"], ["packed", "Packed"], ["shipped", "Shipped"], ["delivered", "Delivered"], ["cancelled", "Cancelled"], ["refunded", "Refunded"], ["pending_payment", "Unpaid"]] as const;
const EXC = [["", "All"], ["any", "Any exception"], ["unaccepted_24h", "Not accepted in 24 h"], ["stalled_72h", "Stalled"], ["shipping_issue", "Delivery problem"], ["late_delivery", "Late"]] as const;
const when = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

/** Marketplace-wide orders: one row per seller order, with its customer order, payment, shipment, money split and any exception. Customer contact details are never listed. */
export async function RealAdminOrders({ sp: raw }: { sp: Record<string, string> }) {
  let sp = raw;
  const ctx = await adminCtx("/admin/orders");
  const page = Math.max(1, Number(sp.page) || 1);
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (sp.shop && !UUID.test(sp.shop)) sp = { ...sp, shop: "" };
  const params = { q: sp.q, status: sp.status, shop: sp.shop, exception: sp.exception, sort: sp.sort };
  const [data, shops] = await Promise.all([call<OrdersPage>(ctx, "admin_orders_page", sp.q || null, sp.status && STATUSES.some(([k]) => k === sp.status) ? sp.status : null, sp.shop || null, sp.exception && EXC.some(([k]) => k === sp.exception) ? sp.exception : null, ["new", "old", "value"].includes(sp.sort) ? sp.sort : "new", page, SIZE), shopOptions(ctx)]);
  return (
    <div className="space-y-6">
      <PageHeader title="Orders" sub="Every seller order across the marketplace. A checkout with several sellers appears as one row per seller." action={<a href={href("/api/admin/export/orders", params)} className={btn("outline", "md")}><Download className="size-4" aria-hidden /> Download CSV</a>} />
      <form action="/admin/orders" className="flex flex-wrap items-end gap-3">
        {sp.status && <input type="hidden" name="status" value={sp.status} />}{sp.exception && <input type="hidden" name="exception" value={sp.exception} />}
        <label className="min-w-64 flex-1 text-sm"><span className="mb-1 block font-semibold">Search</span><span className="relative block"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /><input name="q" defaultValue={sp.q} placeholder="Order or checkout id, customer, shop, product, tracking number" className={`${inputCls} pl-9`} /></span></label>
        <label className="text-sm"><span className="mb-1 block font-semibold">Shop</span><select name="shop" defaultValue={sp.shop ?? ""} className={`${inputCls} w-48`}><option value="">All shops</option>{shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="text-sm"><span className="mb-1 block font-semibold">Sort</span><select name="sort" defaultValue={sp.sort ?? "new"} className={`${inputCls} w-40`}><option value="new">Newest first</option><option value="old">Oldest first</option><option value="value">Highest value</option></select></label>
        <button className={btn("primary", "md")}>Apply</button>
      </form>
      <Chips items={STATUSES} current={sp.status ?? ""} base="/admin/orders" params={params} name="status" />
      <Chips items={EXC} current={sp.exception ?? ""} base="/admin/orders" params={params} name="exception" />
      {!data.rows.length ? <EmptyState emoji="📦" title="No orders match" hint="Change the filters, or wait for customers to place orders." /> : (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full min-w-[980px] text-sm">
            <caption className="sr-only">Orders</caption>
            <thead className="border-b border-line bg-surface2/60"><tr><th className={TH}>Order</th><th className={TH}>Shop</th><th className={TH}>Customer</th><th className={`${TH} text-right`}>Total</th><th className={`${TH} text-right`}>Commission</th><th className={TH}>Status</th><th className={TH}>Shipment</th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.rows.map((r) => (
                <tr key={r.id} className="transition hover:bg-surface2/50">
                  <td className={TD}><Link href={`/admin/orders/${r.id}`} className="font-semibold underline-offset-4 hover:underline">{r.items ?? "Order"}</Link><div className="mt-0.5 font-mono text-xs text-muted">#{r.id.slice(0, 8)} · {when(r.created_at)}</div>
                    {r.flags.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{r.flags.map((f) => <Badge key={f} tone="bad">{FLAG_LABEL[f] ?? f}</Badge>)}</div>}</td>
                  <td className={TD}><Link href={`/admin/orders?shop=${r.vendor_id}`} className="hover:underline">{r.vendor}</Link></td>
                  <td className={TD}>{r.customer_name || "Customer"}<div className="text-xs text-muted">{r.city}</div></td>
                  <td className={`${TD} text-right tabular-nums`}>{formatINRExact(r.gross)}{r.refunded > 0 && <div className="text-xs text-bad">refunded {formatINRExact(r.refunded)}</div>}</td>
                  <td className={`${TD} text-right tabular-nums text-muted`}>{formatINRExact(r.commission)}</td>
                  <td className={TD}><StatusPill status={r.status} />{r.settled && <div className="mt-1 text-xs text-ok">paid out</div>}</td>
                  <td className={TD}>{r.shipment ? <><span className="capitalize">{r.shipment.status.replace(/_/g, " ")}</span><div className="text-xs text-muted">{r.shipment.carrier} · <span className="font-mono">{r.shipment.tracking}</span></div></> : <span className="text-muted">None yet</span>}</td>
                </tr>))}
            </tbody>
          </table>
        </div>)}
      <Pager base="/admin/orders" params={params} page={page} total={data.total} size={SIZE} />
    </div>
  );
}
