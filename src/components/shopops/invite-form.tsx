"use client";
import { useActionState, useState } from "react";
import { Loader2 } from "lucide-react";
import { btn, inputCls } from "@/components/ui";
import { inviteAction, type InviteState } from "@/app/seller/team/actions";

/** Invite someone. The one-time link is shown here and nowhere else; copy it and send it to them. */
export function InviteForm() {
  const [state, action, pending] = useActionState<InviteState, FormData>(inviteAction, {});
  const [copied, setCopied] = useState(false);
  const link = state.token ? `${typeof window === "undefined" ? "" : window.location.origin}/team/accept?token=${state.token}` : "";
  return (
    <div className="space-y-4">
      <form action={action} className="flex flex-wrap items-end gap-3">
        <label className="text-sm"><span className="mb-1 block font-semibold">E-mail address</span><input name="email" type="email" required maxLength={120} className={`${inputCls} w-72`} placeholder="name@example.com" /></label>
        <label className="text-sm"><span className="mb-1 block font-semibold">Role</span><select name="role" defaultValue="staff" className={`${inputCls} w-40`}><option value="staff">Staff</option><option value="manager">Manager</option></select></label>
        <button disabled={pending} className={btn("primary", "sm")}>{pending && <Loader2 className="size-4 animate-spin" aria-hidden />} Create invitation</button>
      </form>
      {state.error && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{state.error}</p>}
      {link && (
        <div role="status" className="space-y-2 rounded-xl border-2 border-ink bg-sun/30 p-4 text-sm">
          <p className="font-semibold">Invitation for {state.email}. Send them this link; it is shown only once and works for 7 days.</p>
          <input readOnly value={link} aria-label="Invitation link" onFocus={(e) => e.currentTarget.select()} className={`${inputCls} font-mono text-xs`} />
          <button type="button" className={btn("outline", "sm")} onClick={() => { void navigator.clipboard?.writeText(link).then(() => setCopied(true)).catch(() => {}); }}>{copied ? "Copied" : "Copy link"}</button>
          <p className="text-xs text-muted">Bazaar does not send e-mail yet. They must sign in (or sign up) with exactly this address and confirm it before the link works.</p>
        </div>)}
    </div>
  );
}
