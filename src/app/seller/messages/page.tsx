import Link from "next/link";
import { authMode } from "@/lib/auth/config";
import { getShopCtx } from "@/lib/seller-shop";
import { shopConversations } from "@/modules/messaging/pg";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { Flash } from "@/components/flash";
import { when } from "@/components/returns/parts";

export const metadata = { title: "Messages" };
export default async function SellerMessages({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Messages" /><p className="rounded-xl border border-line p-5 text-sm text-muted">Messaging runs on real accounts. The labelled demo has no inbox.</p></div>;
  const ctx = await getShopCtx("/seller/messages");
  const r = await shopConversations(ctx.pool, ctx.claims, ctx.shop.id); const rows = r.ok ? r.value : [];
  return (
    <div className="space-y-6">
      <PageHeader title="Messages" sub={`${ctx.shop.name}. Customers write to the shop; owners and managers reply. Everyone on the team can read.`} />
      <Flash sp={sp} />
      {!rows.length ? <EmptyState emoji="✉️" title="No messages yet" hint="When a customer writes to your shop it shows here and you get an alert." /> : (
        <ul className="space-y-3">{rows.map((c) => (
          <li key={c.id}><Card className="flex flex-wrap items-center justify-between gap-3 p-4"><div><Link href={`/seller/messages/${c.id}`} className="font-semibold underline-offset-4 hover:underline">{c.subject}</Link>
            <p className="text-xs text-muted">{c.customer}{c.order_id ? ` · order #${c.order_id.slice(0, 8)}` : ""} · {when(c.last_message_at)}</p><p className="mt-1 text-sm text-muted">{c.preview}</p></div>
            <span className="flex gap-2">{c.blocked && <Badge tone="bad">Blocked</Badge>}{c.unread > 0 && <Badge tone="warn">{c.unread} new</Badge>}</span></Card></li>))}</ul>)}
    </div>
  );
}
