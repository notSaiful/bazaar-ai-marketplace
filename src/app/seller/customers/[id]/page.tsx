import Link from "next/link";
import { getShopCtx } from "@/lib/seller-shop";
import { customerOrders, listCustomers } from "@/modules/shopops/pg";
import { formatINR } from "@/lib/money";
import { Card, EmptyState, PageHeader, StatusPill, btn, inputCls } from "@/components/ui";
import { Missing } from "@/components/missing";
import { Flash } from "@/components/flash";
import { saveNoteAction } from "../actions";

export const metadata = { title: "Customer" };
export default async function SellerCustomer({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams; const ctx = await getShopCtx(`/seller/customers/${id}`);
  if (!ctx.canEdit) return <EmptyState emoji="🔒" title="Owners and managers see customers" />;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <Missing what="customer" />;
  const [list, orders] = await Promise.all([listCustomers(ctx.pool, ctx.claims, ctx.shop.id), customerOrders(ctx.pool, ctx.claims, ctx.shop.id, id)]);
  const c = list.ok ? list.value.find((x) => x.customer === id) : undefined;
  if (!c || !orders.ok) return <Missing what="customer" />;
  return (
    <div className="space-y-6">
      <PageHeader title={c.first_name} sub={`${c.city ?? ""} · ${c.orders} order${c.orders === 1 ? "" : "s"} · ${formatINR(c.spent)} kept after refunds`} />
      <Flash sp={sp} />
      <Card className="p-5"><h2 className="mb-3 font-display text-xl">Your notes</h2>
        <form action={saveNoteAction} className="space-y-3"><input type="hidden" name="customer" value={id} />
          <label className="block text-sm"><span className="mb-1 block font-semibold">Note (only your shop&apos;s owner and managers see it)</span><textarea name="note" rows={4} maxLength={1000} defaultValue={c.note ?? ""} className={`${inputCls} h-auto py-2`} /></label>
          <label className="block text-sm"><span className="mb-1 block font-semibold">Tags (comma separated, up to 5)</span><input name="tags" defaultValue={c.tags.join(", ")} className={inputCls} placeholder="gift, vip" /></label>
          <button className={btn("primary", "sm")}>Save</button></form>
        <p className="mt-3 text-xs text-muted">Keep notes factual and about serving the customer. Do not store personal details Bazaar does not show you.</p></Card>
      <Card className="p-5"><h2 className="mb-3 font-display text-xl">Orders with your shop</h2>
        <ul className="divide-y divide-line text-sm">{orders.value.map((o) => <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span><Link href={`/seller/orders/${o.id}`} className="font-mono text-xs underline">#{o.id.slice(0, 8)}</Link> · {o.items}<span className="text-xs text-muted"> · {new Date(o.at).toLocaleDateString("en-IN")}</span></span><span className="flex items-center gap-3"><span className="tabular-nums">{formatINR(o.gross)}</span><StatusPill status={o.status} /></span></li>)}</ul></Card>
      <Link href="/seller/customers" className="text-sm font-semibold underline">All customers</Link>
    </div>
  );
}
