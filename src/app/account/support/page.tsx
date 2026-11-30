import Link from "next/link";
import { redirect } from "next/navigation";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { CATEGORY_LABEL, myTickets } from "@/modules/support/pg";
import { Card, EmptyState, PageHeader, btn } from "@/components/ui";
import { Flash } from "@/components/flash";
import { TicketBadge } from "@/components/support/parts";
import { when } from "@/components/returns/parts";

export const metadata = { title: "Help and support" };
export default async function MySupport({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Help and support" /><p className="rounded-xl border border-line p-5 text-sm text-muted">Support tickets run on real accounts. The labelled demo has no ticket system.</p></div>;
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect("/login?next=/account/support");
  const r = await myTickets(pool, a.claims); const rows = r.ok ? r.value : [];
  return (
    <div className="space-y-6">
      <PageHeader title="Help and support" sub="Ask a question or report a problem. We reply here and send you an alert." action={<Link href="/account/support/new" className={btn("primary", "sm")}>New ticket</Link>} />
      <Flash sp={sp} />
      {!rows.length ? <EmptyState emoji="💬" title="No tickets yet" hint="If something is wrong with an order, open a ticket from the order page so we can see it." action={<Link href="/account/support/new" className={btn("outline", "sm")}>Ask for help</Link>} /> : (
        <ul className="space-y-3">{rows.map((t) => (
          <li key={t.id}><Card className="flex flex-wrap items-center justify-between gap-3 p-4"><div><Link href={`/account/support/${t.id}`} className="font-semibold underline-offset-4 hover:underline">{t.subject}</Link>
            <p className="text-xs text-muted tabular-nums">#{t.no} · {CATEGORY_LABEL[t.category]} · {t.messages} message{t.messages === 1 ? "" : "s"} · updated {when(t.updated_at)}</p></div><TicketBadge status={t.status} /></Card></li>))}</ul>)}
    </div>
  );
}
