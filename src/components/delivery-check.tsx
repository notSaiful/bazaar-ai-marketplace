"use client";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { Truck } from "lucide-react";
import { useT } from "./lang";

/**
 * Product page: "Delivery by Wed, 2 Dec to 411045". The date comes from the server (the same calculation
 * the cart uses, from the seller's city), so it always matches checkout. The pincode is remembered in
 * this browser only. The serviceability rule mirrors checkPincode() in store.ts; checkout re-checks on the
 * server, so this is a preview, never the decision.
 */
const KEY = "bz_pin";
const EVT = "bz-pin";
const subscribe = (cb: () => void) => {
  window.addEventListener("storage", cb);
  window.addEventListener(EVT, cb);
  return () => { window.removeEventListener("storage", cb); window.removeEventListener(EVT, cb); };
};
const readPin = () => { try { const v = localStorage.getItem(KEY) ?? ""; return /^[1-9]\d{5}$/.test(v) ? v : ""; } catch { return ""; } };
const savePin = (v: string) => { try { localStorage.setItem(KEY, v); } catch {} window.dispatchEvent(new Event(EVT)); };
const serviceable = (pin: string) => !(pin.startsWith("19") || pin.startsWith("79"));

export function DeliveryCheck({ eta }: { eta: string }) {
  const t = useT();
  const pin = useSyncExternalStore(subscribe, readPin, () => "");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = draft.trim();
    if (!/^[1-9]\d{5}$/.test(v)) { setInvalid(true); return; }
    setInvalid(false);
    savePin(v);
    setEditing(false);
  };

  const showForm = editing || !pin;
  return (
    <div data-delivery className="rounded-xl border border-line p-3 text-sm">
      <div className="flex items-start gap-2.5">
        <Truck className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
        <div className="min-w-0 flex-1" aria-live="polite">
          {showForm ? (
            <form onSubmit={submit} className="space-y-1.5">
              <label htmlFor="pdp-pin" className="block font-medium">{t("browse.delivery.check")}</label>
              <div className="flex gap-2">
                <input
                  id="pdp-pin"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  maxLength={6}
                  placeholder={t("browse.delivery.pincode")}
                  value={draft}
                  onChange={(e) => { setDraft(e.target.value.replace(/\D/g, "")); setInvalid(false); }}
                  aria-invalid={invalid}
                  aria-describedby={invalid ? "pdp-pin-err" : undefined}
                  className="h-9 w-32 rounded-lg border border-line bg-bg px-3 tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-fg/20"
                />
                <button type="submit" className="h-9 rounded-lg border border-line px-3 font-medium transition hover:bg-surface2">{t("browse.delivery.go")}</button>
              </div>
              {invalid && <p id="pdp-pin-err" className="text-xs text-bad">{t("browse.delivery.invalid")}</p>}
            </form>
          ) : serviceable(pin) ? (
            <p><span className="font-medium">{t("browse.delivery.byTo", { date: eta, pin })}</span></p>
          ) : (
            <p className="text-bad">{t("browse.delivery.no", { pin })}</p>
          )}
        </div>
        {!showForm && (
          <button type="button" onClick={() => { setDraft(pin); setEditing(true); }} className="shrink-0 text-sm font-medium underline-offset-4 hover:underline">{t("browse.delivery.change")}</button>
        )}
      </div>
    </div>
  );
}
