import Link from "next/link";
import { authMode } from "@/lib/auth/config";
import { adminCtx } from "@/modules/admin/pg";
import { CATEGORY_LABEL, adminTickets } from "@/modules/support/pg";
import { Badge, Card, EmptyState, PageHeader, inputCls } from "@/components/ui";
import { Flash } from "@/components/flash";
import { Chips, Pager } from "@/components/admin/list-ui";
import { PRIORITY_TONE, TicketBadge } from "@/components/support/parts";
import { when } from "@/components/returns/parts";

export const metadata = { title: "Support" };
const TABS = [["", "All"], ["open", "Open"], ["waiting_customer", "Waiting for customer"], ["resolved", "Resolved"], ["closed", "Closed"]] as const;
export default async function AdminSupport({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Support" /><p className="rounded-xl border border-line p-5 text-sm text-muted">Support tickets run on real accounts (PostgreSQL). The labelled demo has no ticket system.</p></div>;
  const ctx = await adminCtx("/admin/support");
  const status = TABS.some(([k]) => k === sp.status) ? sp.status : ""; const mine = sp.mine === "1"; const q = (sp.q ?? "").slice(0, 80); const page = Math.max(1, Number(sp.page) || 1);
  const r = await adminTickets(ctx.pool, ctx.claims, status || undefined, mine, q || undefined, page);
  const v = r.ok ? r.value : { counts: {} as Record<string, number>, total: 0, rows: [] };
  return (
    <div className="space-y-6">
      <PageHeader title="Support" sub="Customer tickets across all shops, most urgent first. Tickets cannot move money; refunds go through Returns." />
      <Flash sp={sp} />
      {!r.ok && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{r.error}</p>}
      <section className="grid gap-3 sm:grid-cols-4" aria-label="Queue">{[["Open", v.counts.open], ["Unassigned and open", v.counts.unassigned_open], ["Urgent and open", v.counts.urgent_open], ["Waiting for customer", v.counts.waiting_customer]].map(([l, n]) => <div key={l as string} className="rounded-xl border-2 border-ink bg-surface p-4"><p className="text-xs font-semibold text-muted">{l}</p><p className="mt-1 font-display text-3xl tabular-nums">{n ?? 0}</p></div>)}</section>
      <div className="flex flex-wrap items-center gap-3">
        <Chips items={TABS} current={status} base="/admin/support" params={{ status, mine: mine ? "1" : undefined, q }} name="status" />
        <Link href={`/admin/support?${new URLSearchParams({ ...(status ? { status } : {}), ...(mine ? {} : { mine: "1" }), ...(q ? { q } : {}) })}`} aria-pressed={mine} className={`rounded-full border-2 px-3.5 py-1.5 text-sm font-semibold ${mine ? "border-ink bg-sun text-sun-fg" : "border-line text-muted"}`}>Assigned to me</Link>
        <form className="ml-auto flex gap-2" role="search"><input type="hidden" name="status" value={status} /><input name="q" defaultValue={q} placeholder="Search title or ticket number" aria-label="Search tickets" className={`${inputCls} w-64`} /></form>
      </div>
      {!v.rows.length ? <EmptyState emoji="🎧" title="No tickets here" hint="Tickets customers open appear here." /> : (
        <ul className="space-y-3">{v.rows.map((t) => (
          <li key={t.id}><Card className="flex flex-wrap items-center justify-between gap-3 p-4"><div><div className="flex flex-wrap items-center gap-2"><Link href={`/admin/support/${t.id}`} className="font-semibold underline-offset-4 hover:underline">{t.subject}</Link><Badge tone={PRIORITY_TONE[t.priority ?? "normal"]}>{t.priority}</Badge>{t.last_from === "customer" && t.status === "open" && <Badge tone="warn">Customer is waiting</Badge>}</div>
            <p className="text-xs text-muted tabular-nums">#{t.no} · {CATEGORY_LABEL[t.category]}{t.shop ? ` · ${t.shop}` : ""}{t.assigned_to ? "" : " · unassigned"} · {t.messages} message{t.messages === 1 ? "" : "s"} · updated {when(t.updated_at)}</p></div><TicketBadge status={t.status} /></Card></li>))}</ul>)}
      <Pager base="/admin/support" params={{ status, mine: mine ? "1" : undefined, q }} page={page} total={v.total} size={25} />
    </div>
  );
}
