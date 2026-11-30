import type { ReactNode } from "react";
import { Badge, Card, btn, inputCls } from "@/components/ui";
import { CATEGORY_LABEL, STATUS_LABEL, STATUS_TONE, type TicketDetail } from "@/modules/support/pg";
import { when } from "@/components/returns/parts";

export function TicketBadge({ status }: { status: string }) { return <Badge tone={STATUS_TONE[status] ?? "neutral"}>{STATUS_LABEL[status] ?? status}</Badge>; }
export const PRIORITY_TONE: Record<string, "bad" | "warn" | "neutral" | "accent"> = { urgent: "bad", high: "warn", normal: "neutral", low: "neutral" };
const WHO: Record<string, string> = { customer: "Customer", admin: "Bazaar support", seller: "Shop", system: "System" };

/** The conversation. Internal notes (administrators only) are drawn differently and labelled. */
export function Thread({ messages, viewer }: { messages: TicketDetail["messages"]; viewer: TicketDetail["role"] }) {
  return (
    <ol className="space-y-3" aria-label="Conversation">
      {messages.map((m) => {
        const mine = m.role === viewer && !m.internal;
        return (
          <li key={m.id} className={`max-w-[46rem] rounded-xl border-2 p-3 text-sm ${m.internal ? "border-dashed border-warn bg-warn/10" : mine ? "ml-auto border-ink bg-sun/30" : "border-line bg-surface"}`}>
            <p className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted"><span className="font-semibold text-fg">{WHO[m.role] ?? m.role}</span>{m.internal && <Badge tone="warn">Internal note, only administrators see this</Badge>}<span className="tabular-nums">{when(m.at)}</span></p>
            <p className="whitespace-pre-wrap">{m.body}</p>
          </li>);
      })}
    </ol>
  );
}

export function TicketHeaderCard({ d }: { d: TicketDetail }) {
  const t = d.ticket;
  return (
    <Card className="space-y-1 p-4 text-sm"><div className="flex flex-wrap items-center gap-2"><TicketBadge status={t.status} /><Badge tone="neutral">{CATEGORY_LABEL[t.category] ?? t.category}</Badge>{d.role === "admin" && <Badge tone={PRIORITY_TONE[t.priority]}>{t.priority}</Badge>}</div>
      <p className="text-xs text-muted tabular-nums">Ticket #{t.no} · opened {when(t.created_at)} · updated {when(t.updated_at)}{t.shop ? ` · ${t.shop}` : ""}{t.order_id ? ` · order #${t.order_id.slice(0, 8)}` : ""}{t.order_status ? ` (${t.order_status.replace("_", " ")})` : ""}</p></Card>
  );
}

export function ReplyForm({ id, action, label = "Send reply", photos = false, note }: { id: string; action: (f: FormData) => Promise<void>; label?: string; photos?: boolean; note?: ReactNode }) {
  return (
    <form action={action} encType={photos ? "multipart/form-data" : undefined} className="space-y-3"><input type="hidden" name="id" value={id} />
      <label className="block text-sm"><span className="mb-1 block font-semibold">{label === "Add internal note" ? "Internal note" : "Your reply"}</span><textarea name="body" required rows={4} maxLength={4000} className={`${inputCls} h-auto py-2`} /></label>
      {photos && <label className="block text-sm"><span className="mb-1 block font-semibold">Photos (optional, JPEG/PNG/WebP, 2 MB each)</span><input name="photos" type="file" multiple accept="image/jpeg,image/png,image/webp" className="text-sm" /></label>}
      {note}
      <button className={btn(label === "Add internal note" ? "outline" : "primary", "sm")}>{label}</button>
    </form>
  );
}
