import Link from "next/link";
import { Badge, btn } from "@/components/ui";
import { lifecycleAction } from "@/app/seller/products/editor-actions";
import { ConfirmButton } from "./confirm-submit";
import type { Issue } from "@/modules/seller-catalogue/pg";

const TONE: Record<string, "ok" | "warn" | "bad" | "neutral" | "accent"> = { live: "ok", draft: "neutral", pending_review: "warn", rejected: "bad", archived: "neutral", flagged: "bad" };
const WORD: Record<string, string> = { live: "Live", draft: "Draft", pending_review: "In review", rejected: "Rejected", archived: "Archived", flagged: "On hold" };

function Op({ product, op, label, variant = "outline", disabled, confirm }: { product: string; op: string; label: string; variant?: "primary" | "outline" | "danger" | "ghost"; disabled?: boolean; confirm?: string }) {
  return <form action={lifecycleAction}><input type="hidden" name="product" value={product} /><input type="hidden" name="op" value={op} />{confirm ? <ConfirmButton message={confirm} disabled={disabled} className={btn(variant)}>{label}</ConfirmButton> : <button disabled={disabled} className={btn(variant)}>{label}</button>}</form>;
}

/** Status, the readiness checklist (what blocks publishing, what only improves the listing), and every lifecycle action. */
export function PublishPanel({ id, status, issues, canEdit }: { id: string; status: string; issues: Issue[]; canEdit: boolean }) {
  const errors = issues.filter((i) => i.level === "error"), warnings = issues.filter((i) => i.level === "warning");
  return (
    <section id="publish" className="scroll-mt-24 space-y-4 rounded-xl border border-line bg-surface p-5" aria-label="Publish">
      <div className="flex items-center justify-between gap-2"><h2 className="text-base font-semibold">Publish</h2><Badge tone={TONE[status] ?? "neutral"}>{WORD[status] ?? status}</Badge></div>
      {status === "pending_review" && <p className="text-sm text-muted">The marketplace team is reviewing this product. You will be notified. You can withdraw it to keep editing.</p>}
      {status === "rejected" && <p className="text-sm text-bad">This product was rejected. Check <Link href="/account/notifications" className="underline">your notifications</Link> for the reason, fix it, then rework and resubmit.</p>}
      {status === "live" && <p className="text-sm text-muted">Shoppers can find and buy this product. <Link href={`/product/${id}`} className="underline hover:text-fg">View it in the shop</Link></p>}
      {status === "draft" && (errors.length === 0 ? <p className="text-sm text-ok">Everything required is in place.</p> : <p className="text-sm text-muted">Fix {errors.length === 1 ? "this" : "these"} to publish:</p>)}
      {status !== "archived" && (errors.length > 0 || warnings.length > 0) && (
        <ul className="space-y-2 text-sm" aria-label="Checklist">
          {errors.map((i, n) => <li key={`e${n}`} className="flex gap-2"><span aria-hidden className="mt-0.5 text-bad">●</span><span><span className="sr-only">Required: </span>{i.message}</span></li>)}
          {warnings.map((i, n) => <li key={`w${n}`} className="flex gap-2 text-muted"><span aria-hidden className="mt-0.5 text-warn">●</span><span><span className="sr-only">Suggestion: </span>{i.message}</span></li>)}
        </ul>)}
      {canEdit ? (
        <div className="flex flex-wrap gap-2 pt-1">
          {status === "draft" && <Op product={id} op="publish" label="Publish" variant="primary" disabled={errors.length > 0} />}
          {status === "rejected" && <Op product={id} op="resubmit" label="Rework and resubmit" variant="primary" />}
          {(status === "live" || status === "pending_review") && <Op product={id} op="unpublish" label={status === "live" ? "Take off sale" : "Withdraw"} />}
          {status === "archived" ? <Op product={id} op="restore" label="Restore" /> : status !== "rejected" && <Op product={id} op="archive" label="Archive" variant="ghost" />}
          <Op product={id} op="duplicate" label="Duplicate" variant="ghost" />
          {(status === "draft" || status === "archived" || status === "rejected") && <Op product={id} op="delete" label="Delete" variant="ghost" confirm="Delete this product and its photos for good? This cannot be undone." />}
        </div>) : <p className="text-sm text-muted">Only owners and managers can publish or change products.</p>}
    </section>
  );
}
