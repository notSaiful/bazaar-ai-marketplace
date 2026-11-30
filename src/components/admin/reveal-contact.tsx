"use client";
import { useActionState } from "react";
import { Eye, Loader2 } from "lucide-react";
import { revealContactAction, type RevealState } from "@/app/admin/finance-actions";
import { btn, inputCls } from "@/components/ui";

/** Contact details stay masked. Showing them needs a reason; the server writes the reason and the administrator to the audit log, and the details are returned here, never put in a URL. */
export function RevealContact({ order, masked }: { order: string; masked: string }) {
  const [state, action, pending] = useActionState<RevealState, FormData>(revealContactAction, {});
  if (state.contact) {
    const c = state.contact;
    return (
      <div role="status" className="space-y-1 rounded-lg border-2 border-ink bg-sun/30 p-3 text-sm">
        <p className="font-semibold">{c.name}</p><p>{c.phone}</p><p>{c.address}, {c.city} {c.pincode}</p>
        <p className="pt-1 text-xs text-muted">This view was recorded in the audit log.</p>
      </div>);
  }
  return (
    <form action={action} className="space-y-2 text-sm">
      <p>Phone {masked} <span className="text-muted">(address hidden)</span></p>
      <input type="hidden" name="order" value={order} />
      <label className="block"><span className="mb-1 block font-semibold">Reason to see contact details</span><input name="reason" required minLength={3} maxLength={120} placeholder="For example: courier needs the address" className={inputCls} /></label>
      {state.error && <p role="alert" className="text-bad">{state.error}</p>}
      <button disabled={pending} className={btn("outline", "sm")}>{pending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Eye className="size-3.5" aria-hidden />} Reveal and record</button>
    </form>
  );
}
