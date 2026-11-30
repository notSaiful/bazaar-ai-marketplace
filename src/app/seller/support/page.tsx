import Link from "next/link";
import { authMode } from "@/lib/auth/config";
import { getShopCtx } from "@/lib/seller-shop";
import { CATEGORY_LABEL, sellerTickets } from "@/modules/support/pg";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { Flash } from "@/components/flash";
import { TicketBadge } from "@/components/support/parts";
import { when } from "@/components/returns/parts";

export const metadata = { title: "Customer support" };
export default async function SellerSupport({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Customer support" /><p className="rounded-xl border border-line p-5 text-sm text-muted">Support tickets run on real accounts. The labelled demo has no ticket system.</p></div>;
  const ctx = await getShopCtx("/seller/support");
  const r = await sellerTickets(ctx.pool, ctx.claims, ctx.shop.id); const rows = r.ok ? r.value : [];
  return (
    <div className="space-y-6">
      <PageHeader title="Customer support" sub={`${ctx.shop.name}. Tickets customers opened about your orders. Marketplace support handles them too; you can add what you know.`} />
      <Flash sp={sp} />
      {!rows.length ? <EmptyState emoji="💬" title="No tickets about your orders" hint="When a customer asks for help with one of your orders it shows here." /> : (
        <ul className="space-y-3">{rows.map((t) => (
          <li key={t.id}><Card className="flex flex-wrap items-center justify-between gap-3 p-4"><div><Link href={`/seller/support/${t.id}`} className="font-semibold underline-offset-4 hover:underline">{t.subject}</Link>
            <p className="text-xs text-muted tabular-nums">#{t.no} · {CATEGORY_LABEL[t.category]} · {t.customer} · order #{t.order_id?.slice(0, 8)} · updated {when(t.updated_at)}</p></div><TicketBadge status={t.status} /></Card></li>))}</ul>)}
    </div>
  );
}
