import Link from "next/link";
import { authMode } from "@/lib/auth/config";
import { getShopCtx } from "@/lib/seller-shop";
import { SEGMENTS, listCustomers } from "@/modules/shopops/pg";
import { formatINR } from "@/lib/money";
import { Badge, Card, EmptyState, PageHeader, inputCls } from "@/components/ui";
import { Chips } from "@/components/admin/list-ui";
import { Flash } from "@/components/flash";

export const metadata = { title: "Customers" };
export default async function SellerCustomers({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Customers" /><p className="rounded-xl border border-line p-5 text-sm text-muted">The customer list runs on real accounts (PostgreSQL).</p></div>;
  const ctx = await getShopCtx("/seller/customers");
  if (!ctx.canEdit) return <EmptyState emoji="🔒" title="Owners and managers see customers" hint="Customer information is limited to the people who run the shop." />;
  const seg = SEGMENTS.some(([k]) => k === sp.segment) ? sp.segment : ""; const q = (sp.q ?? "").slice(0, 60);
  const r = await listCustomers(ctx.pool, ctx.claims, ctx.shop.id, seg || undefined, q || undefined); const rows = r.ok ? r.value : [];
  return (
    <div className="space-y-6">
      <PageHeader title="Customers" sub={`${ctx.shop.name}. People who bought from your shop. You see first names and cities only: no phone numbers, addresses or e-mail. Use the information to serve their orders and answer their questions.`} />
      <Flash sp={sp} />
      <div className="flex flex-wrap items-center gap-3"><Chips items={SEGMENTS} current={seg} base="/seller/customers" params={{ segment: seg, q }} name="segment" />
        <form className="ml-auto" role="search"><input type="hidden" name="segment" value={seg} /><input name="q" defaultValue={q} placeholder="Search name, city or tag" aria-label="Search customers" className={`${inputCls} w-64`} /></form></div>
      {!rows.length ? <EmptyState emoji="👥" title="No customers here" hint="Customers appear after their first paid order." /> : (
        <Card className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm"><caption className="sr-only">Customers</caption>
          <thead className="border-b border-line bg-surface2/60 text-left text-xs text-muted"><tr><th className="px-4 py-2.5 font-semibold">Customer</th><th className="px-4 py-2.5 text-right font-semibold">Orders</th><th className="px-4 py-2.5 text-right font-semibold">Kept after refunds</th><th className="px-4 py-2.5 font-semibold">Last order</th><th className="px-4 py-2.5 font-semibold">Tags</th></tr></thead>
          <tbody className="divide-y divide-line">{rows.map((c) => (
            <tr key={c.customer}><td className="px-4 py-3"><Link href={`/seller/customers/${c.customer}`} className="font-semibold underline-offset-4 hover:underline">{c.first_name}</Link><div className="text-xs text-muted">{c.city ?? ""}</div></td>
              <td className="px-4 py-3 text-right tabular-nums">{c.orders}</td><td className="px-4 py-3 text-right tabular-nums">{formatINR(c.spent)}</td>
              <td className="px-4 py-3 text-muted tabular-nums">{new Date(c.last_order_at).toLocaleDateString("en-IN")}{c.lapsed && <> <Badge tone="warn">lapsed</Badge></>}</td>
              <td className="px-4 py-3"><span className="flex flex-wrap gap-1">{c.orders >= 2 && <Badge tone="ok">repeat</Badge>}{c.high_value && <Badge tone="accent">high value</Badge>}{c.tags.map((t) => <Badge key={t} tone="neutral">{t}</Badge>)}</span></td></tr>))}</tbody></table></Card>)}
    </div>
  );
}
