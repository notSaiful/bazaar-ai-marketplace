import Link from "next/link";
import { redirect } from "next/navigation";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { myConversations } from "@/modules/messaging/pg";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { Flash } from "@/components/flash";
import { when } from "@/components/returns/parts";

export const metadata = { title: "Messages" };
export default async function MyMessages({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Messages" /><p className="rounded-xl border border-line p-5 text-sm text-muted">Messaging runs on real accounts. The labelled demo has no inbox.</p></div>;
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect("/login?next=/account/messages");
  const r = await myConversations(pool, a.claims); const rows = r.ok ? r.value : [];
  return (
    <div className="space-y-6">
      <PageHeader title="Messages" sub="Your conversations with shops. To start one, open a shop or an order and choose Message the shop." />
      <Flash sp={sp} />
      {!rows.length ? <EmptyState emoji="✉️" title="No messages yet" hint="Ask a shop about a product or an order: open the shop page or one of your orders." /> : (
        <ul className="space-y-3">{rows.map((c) => (
          <li key={c.id}><Card className="flex flex-wrap items-center justify-between gap-3 p-4"><div><Link href={`/account/messages/${c.id}`} className="font-semibold underline-offset-4 hover:underline">{c.subject}</Link>
            <p className="text-xs text-muted">{c.shop}{c.order_id ? ` · order #${c.order_id.slice(0, 8)}` : ""} · {when(c.last_message_at)}</p><p className="mt-1 text-sm text-muted">{c.preview}</p></div>{c.unread > 0 && <Badge tone="warn">{c.unread} new</Badge>}</Card></li>))}</ul>)}
    </div>
  );
}
