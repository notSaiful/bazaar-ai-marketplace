import type { ReactNode } from "react";
import { Badge, btn, inputCls } from "@/components/ui";
import { formatINRExact } from "@/lib/money";
import { STATUS_LABEL, STATUS_TONE, reasonLabel, type ReturnRow } from "@/modules/returns/pg";

export const when = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export function ReturnBadge({ status }: { status: string }) { return <Badge tone={STATUS_TONE[status] === "muted" ? "neutral" : STATUS_TONE[status]}>{STATUS_LABEL[status] ?? status}</Badge>; }

/** Evidence photos are served by an access-checked route, never by a public URL. */
export function Photos({ ids, base = "/api/returns/media" }: { ids: string[]; base?: string }) {
  if (!ids.length) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Evidence photos">
      {ids.map((id, i) => (
        <li key={id}>
          <a href={`${base}/${id}`} target="_blank" rel="noreferrer">
            {/* Private, access-checked route: next/image cannot optimise it. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`${base}/${id}`} alt={`Evidence photo ${i + 1}`} className="size-20 rounded-lg border-2 border-ink object-cover" width={80} height={80} />
          </a>
        </li>
      ))}
    </ul>
  );
}

export function ReturnSummary({ r, who }: { r: ReturnRow; who?: ReactNode }) {
  return (
    <div className="space-y-1.5 text-sm">
      <p className="font-semibold">{r.items}</p>
      <p className="text-muted">{reasonLabel(r.reason)}{r.details ? ` · “${r.details}”` : ""}</p>
      <p className="text-xs text-muted tabular-nums"><span className="font-mono">#{r.order_id.slice(0, 8)}</span> · asked {when(r.created_at)}{who}</p>
      <p className="text-xs text-muted">Most that can be refunded for these items: {formatINRExact(r.max_refund)}</p>
      {r.decision_note && <p className="text-xs">Note: {r.decision_note}</p>}
      {r.carrier && <p className="text-xs text-muted">Sent back with {r.carrier} · <span className="font-mono">{r.tracking}</span></p>}
      {r.status === "refunded" && r.refund !== null && <p className="text-sm font-semibold text-ok">Refunded {formatINRExact(r.refund)}{r.refund_note ? ` · ${r.refund_note}` : ""}</p>}
    </div>
  );
}

/** Decide on a request: approve, or decline with a reason. */
export function DecideForm({ id, action }: { id: string; action: (f: FormData) => Promise<void> }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <form action={action}><input type="hidden" name="id" value={id} /><input type="hidden" name="decision" value="approve" /><button className={btn("primary", "sm")}>Approve return</button></form>
      <form action={action} className="flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={id} /><input type="hidden" name="decision" value="reject" />
        <input name="note" required aria-label="Reason for declining" placeholder="Reason for declining (shown to the customer)" className={`${inputCls} w-72`} /><button className={btn("outline", "sm")}>Decline</button></form>
    </div>
  );
}

/** Record that the parcel arrived, what the inspection found, whether it goes back on sale, and the refund. */
export function ReceiveForm({ r, action }: { r: ReturnRow; action: (f: FormData) => Promise<void> }) {
  return (
    <details className="rounded-lg bg-surface2 p-3">
      <summary className="cursor-pointer text-sm font-semibold">Parcel received: inspect and refund</summary>
      <form action={action} className="mt-3 grid gap-3 sm:grid-cols-2"><input type="hidden" name="id" value={r.id} />
        <label className="text-sm"><span className="mb-1 block font-semibold">Inspection</span>
          <select name="inspection" className={inputCls} defaultValue="ok"><option value="ok">As expected: full refund</option><option value="damaged">Damaged</option><option value="not_as_described">Not as described</option></select></label>
        <label className="text-sm"><span className="mb-1 block font-semibold">Refund (₹), only if not a full refund</span>
          <input name="refund" type="number" step="0.01" min="0" max={r.max_refund / 100} placeholder={`up to ${(r.max_refund / 100).toFixed(2)}`} className={inputCls} /></label>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" name="restock" value="1" className="size-4" /> Put the items back on sale</label>
        <label className="text-sm sm:col-span-2"><span className="mb-1 block font-semibold">Note (needed if it is not a full refund)</span><input name="note" maxLength={300} className={inputCls} placeholder="What you found" /></label>
        <p className="text-xs text-muted sm:col-span-2">The refund is booked now: it reduces the shop&apos;s payout and the commission in proportion. A refund of ₹0 closes the return without paying anything.</p>
        <div className="sm:col-span-2"><button className={btn("primary", "sm")}>Record inspection and refund</button></div>
      </form>
    </details>
  );
}
