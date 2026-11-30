import Link from "next/link";
import { adminCtx } from "@/modules/admin/pg";
import { ticketDetail } from "@/modules/support/pg";
import { Badge, Card, PageHeader, btn, inputCls } from "@/components/ui";
import { Missing } from "@/components/missing";
import { Flash } from "@/components/flash";
import { Photos, when } from "@/components/returns/parts";
import { ReplyForm, TicketHeaderCard, Thread } from "@/components/support/parts";
import { adminNoteAction, adminReplyAction, adminUpdateAction, discardDraftAction, draftWithAiAction, sendDraftAction } from "../actions";

export const metadata = { title: "Support ticket" };
export default async function AdminTicket({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams; const ctx = await adminCtx(`/admin/support/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <Missing what="ticket" />;
  const r = await ticketDetail(ctx.pool, ctx.claims, id);
  if (!r.ok) return <Missing what="ticket" />;
  const d = r.value; const t = d.ticket; const open = d.drafts?.filter((x) => x.status === "draft") ?? [];
  return (
    <div className="space-y-6">
      <PageHeader title={t.subject} sub={`Support ticket #${t.no} · ${t.customer ?? ""}`} action={t.order_id ? <Link href={`/admin/orders/${t.order_id}`} className={btn("outline", "sm")}>Open the order</Link> : undefined} />
      <Flash sp={sp} />
      <TicketHeaderCard d={d} />
      {t.ai_summary && <p className="rounded-lg bg-surface2 p-3 text-sm"><span className="font-semibold">Assistant&apos;s read:</span> {t.ai_category?.replace("_", " ")} · priority {t.ai_priority} · {t.ai_summary}</p>}
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6">
          <Thread messages={d.messages} viewer="admin" /><Photos ids={d.photos} base="/api/support/media" />
          {(() => { const m = d.messages.map((x) => /conversation ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/.exec(x.body)?.[1]).find(Boolean); return m ? <Link href={`/admin/messages/${m}`} className={btn("outline", "sm")}>Read the reported conversation</Link> : null; })()}
          {t.status !== "closed" && (<>
            <Card className="space-y-3 p-5"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-display text-xl">AI Support Agent</h2>
              <form action={draftWithAiAction}><input type="hidden" name="id" value={id} /><button className={btn("outline", "sm")}>Draft a reply</button></form></div>
              <p className="text-xs text-muted">It reads this ticket and the order&apos;s facts (never phone, address or e-mail) and proposes a reply. It cannot send, refund or change anything: you read, edit and send.</p>
              {open.map((dr) => (
                <div key={dr.id} className="space-y-3 rounded-xl border-2 border-line p-3">
                  <p className="flex flex-wrap items-center gap-2 text-xs text-muted"><Badge tone={dr.mocked ? "neutral" : "accent"}>{dr.mocked ? "Rule-based sample (no AI model connected)" : `${dr.provider} · ${dr.model}`}</Badge>{dr.needs_human && <Badge tone="warn">Needs a human decision</Badge>}<span>{when(dr.created_at)}</span></p>
                  {dr.warnings.length > 0 && <ul role="alert" className="list-disc space-y-0.5 rounded-lg bg-bad/10 py-2 pl-7 pr-3 text-sm text-bad">{dr.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
                  <form action={sendDraftAction} className="space-y-3"><input type="hidden" name="id" value={id} /><input type="hidden" name="draft" value={dr.id} />
                    <label className="block text-sm"><span className="mb-1 block font-semibold">Draft (edit before sending)</span><textarea name="body" required rows={8} maxLength={4000} defaultValue={dr.body} className={`${inputCls} h-auto py-2`} /></label>
                    {dr.needs_human && <label className="flex items-start gap-2 text-sm font-semibold"><input type="checkbox" name="confirmed" value="1" className="mt-0.5 size-4" /> I have read this, checked it against the order, and take responsibility for sending it.</label>}
                    <div className="flex flex-wrap gap-2"><button className={btn("primary", "sm")}>Send to customer</button></div></form>
                  <form action={discardDraftAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="draft" value={dr.id} /><button className={btn("ghost", "sm")}>Discard draft</button></form>
                </div>))}
            </Card>
            <Card className="p-5"><h2 className="mb-3 font-display text-xl">Reply to the customer</h2><ReplyForm id={id} action={adminReplyAction} /></Card>
            <Card className="p-5"><h2 className="mb-3 font-display text-xl">Internal note</h2><ReplyForm id={id} action={adminNoteAction} label="Add internal note" /></Card></>)}
        </div>
        <aside className="space-y-4">
          <Card className="p-4"><h2 className="mb-3 font-semibold">Handle</h2>
            <form action={adminUpdateAction} className="space-y-3"><input type="hidden" name="id" value={id} />
              <label className="block text-sm"><span className="mb-1 block font-semibold">Status</span><select name="status" defaultValue={t.status} className={inputCls}><option value="open">Open</option><option value="waiting_customer">Waiting for customer</option><option value="resolved">Resolved</option><option value="closed">Closed</option></select></label>
              <label className="block text-sm"><span className="mb-1 block font-semibold">Priority</span><select name="priority" defaultValue={t.priority} className={inputCls}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
              <label className="block text-sm"><span className="mb-1 block font-semibold">Assignment</span><select name="assign" defaultValue="" className={inputCls}><option value="">Keep as is{t.assigned_to ? "" : " (unassigned)"}</option><option value="me">Assign to me</option><option value="none">Unassign</option></select></label>
              <button className={btn("primary", "sm")}>Save</button></form></Card>
          {d.events && <Card className="p-4"><h2 className="mb-2 font-semibold">History</h2><ol className="space-y-1 text-xs text-muted" aria-label="Audit trail">{d.events.map((e, i) => <li key={i}><span className="tabular-nums">{when(e.at)}</span> · <span className="text-fg">{e.kind.replace(/_/g, " ")}</span>{e.detail ? ` · ${e.detail}` : ""}</li>)}</ol></Card>}
        </aside>
      </div>
    </div>
  );
}
