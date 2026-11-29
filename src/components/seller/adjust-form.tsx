"use client";
import { useState } from "react";
import { adjustAction, thresholdAction } from "@/app/seller/inventory/actions";
import { btn, inputCls } from "@/components/ui";

const REASONS: Record<string, [string, string][]> = {
  add: [["restock", "Restock: stock received"], ["return_restock", "Customer return put back on the shelf"], ["correction", "Count correction"]],
  remove: [["damage", "Damaged or lost"], ["shrinkage", "Theft or shrinkage"], ["correction", "Count correction"]],
  set: [["correction", "Stock count (set the exact number)"]],
};
export function AdjustForm({ product, variant, available, threshold, back, canEdit }: { product: string; variant: string | null; available: number; threshold: number; back: string; canEdit: boolean }) {
  const [mode, setMode] = useState("add");
  return (
    <div className="space-y-3 rounded-xl bg-surface2 p-4">
      <form action={adjustAction} className="grid gap-3 sm:grid-cols-[9rem_6rem_1fr_1fr_auto] sm:items-end">
        <input type="hidden" name="product" value={product} /><input type="hidden" name="variant" value={variant ?? ""} /><input type="hidden" name="back" value={back} />
        <label className="text-xs text-muted">Change<select name="mode" value={mode} onChange={(e) => setMode(e.target.value)} className={`${inputCls} mt-1`}><option value="add">Add stock</option><option value="remove">Remove stock</option><option value="set">Set exact count</option></select></label>
        <label className="text-xs text-muted">{mode === "set" ? "New count" : "Quantity"}<input name="qty" inputMode="numeric" required placeholder={mode === "set" ? String(available) : "0"} className={`${inputCls} mt-1 tabular-nums`} /></label>
        <label className="text-xs text-muted">Reason<select name="reason" key={mode} className={`${inputCls} mt-1`}>{REASONS[mode].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="text-xs text-muted">Note<span className="text-[11px]"> (optional)</span><input name="note" maxLength={200} placeholder="e.g. PO 118" className={`${inputCls} mt-1`} /></label>
        <button className={btn("primary")}>Update</button>
      </form>
      <form action={thresholdAction} className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
        <input type="hidden" name="product" value={product} /><input type="hidden" name="variant" value={variant ?? ""} /><input type="hidden" name="back" value={back} />
        <label className="text-xs text-muted">Alert me at or below<input name="threshold" inputMode="numeric" defaultValue={threshold} className={`${inputCls} mt-1 w-24 tabular-nums`} /></label>
        <button className={btn("outline", "sm")} disabled={!canEdit} title={canEdit ? undefined : "Owners and managers set alert levels"}>Save level</button>
      </form>
    </div>
  );
}
