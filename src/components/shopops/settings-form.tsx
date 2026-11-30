"use client";
import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { btn, inputCls } from "@/components/ui";
import { saveSettingsAction, type SettingsState } from "@/app/seller/settings/actions";
import type { ShopSettings } from "@/modules/shopops/pg";

export function SettingsForm({ s, readOnly }: { s: ShopSettings; readOnly: boolean }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveSettingsAction, {});
  const f = state.fields ?? {};
  const err = (k: string) => f[k] && <p role="alert" className="mt-1 text-xs text-bad">{f[k]}</p>;
  const dis = readOnly ? { disabled: true } : {};
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      {state.error && !state.fields && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad sm:col-span-2">{state.error}</p>}
      <label className="text-sm"><span className="mb-1 block font-semibold">Shop name</span><input name="name" required defaultValue={s.name} maxLength={60} className={inputCls} {...dis} />{err("name")}</label>
      <label className="text-sm"><span className="mb-1 block font-semibold">City</span><input name="city" defaultValue={s.city ?? ""} maxLength={60} className={inputCls} {...dis} />{err("city")}</label>
      <label className="text-sm sm:col-span-2"><span className="mb-1 block font-semibold">Tagline (shown under your shop name)</span><input name="tagline" defaultValue={s.tagline ?? ""} maxLength={90} className={inputCls} {...dis} />{err("tagline")}</label>
      <label className="text-sm sm:col-span-2"><span className="mb-1 block font-semibold">About the shop (public)</span><textarea name="description" rows={4} defaultValue={s.description ?? ""} maxLength={1000} className={`${inputCls} h-auto py-2`} {...dis} />{err("description")}</label>
      <label className="text-sm"><span className="mb-1 block font-semibold">Support e-mail (private, for the team and Bazaar)</span><input name="support_email" type="email" defaultValue={s.support_email ?? ""} className={inputCls} {...dis} />{err("support_email")}</label>
      <label className="text-sm"><span className="mb-1 block font-semibold">Support phone (private)</span><input name="support_phone" defaultValue={s.support_phone ?? ""} className={inputCls} {...dis} />{err("support_phone")}</label>
      <label className="text-sm"><span className="mb-1 block font-semibold">Usual dispatch time (days)</span><input name="handling_days" type="number" min={0} max={14} defaultValue={s.handling_days} className={inputCls} {...dis} />{err("handling_days")}</label>
      <label className="text-sm sm:col-span-2"><span className="mb-1 block font-semibold">Extra return notes (e.g. “keep the box”)</span><textarea name="return_note" rows={3} defaultValue={s.return_note ?? ""} maxLength={600} className={`${inputCls} h-auto py-2`} {...dis} />{err("return_note")}
        <span className="mt-1 block text-xs text-muted">Notes only. The return window and refund rules are set by the marketplace and cannot be changed here.</span></label>
      {!readOnly && <div className="sm:col-span-2"><button disabled={pending} className={btn("primary")}>{pending && <Loader2 className="size-4 animate-spin" aria-hidden />} Save settings</button></div>}
    </form>
  );
}
