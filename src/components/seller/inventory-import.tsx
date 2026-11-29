"use client";
import { useState } from "react";
import { useSubmit } from "./use-submit";
import { importInventoryAction, type InvImportState } from "@/app/seller/inventory/actions";
import { btn } from "@/components/ui";
import { cn } from "@/lib/utils";

export function InventoryImport() {
  const [s, onSubmit, pending] = useSubmit<InvImportState>(importInventoryAction, {});
  const [name, setName] = useState(""); const [mode, setMode] = useState<"check" | "apply">("check");
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <input type="hidden" name="mode" value={mode} />
      <label className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed border-line px-4 py-7 text-center transition hover:border-accent">
        <span className="text-sm font-medium">{name || "Choose a CSV file"}</span><span className="text-xs text-muted">Columns: sku, mode (set, add or remove), qty, note</span>
        <input type="file" name="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => { setName(e.target.files?.[0]?.name ?? ""); setMode("check"); }} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={() => setMode("check")} disabled={pending || !name} className={btn("outline")}>{pending && mode === "check" ? "Checking…" : "Check file"}</button>
        {s.ok && !s.message && <button onClick={() => setMode("apply")} disabled={pending} className={btn("primary")}>Apply {s.preview?.filter((p) => p.before !== p.after).length ?? 0} change(s)</button>}
        <span role="status" className="text-sm text-ok">{s.message}</span>
      </div>
      {s.error && <p role="alert" className="text-sm text-bad">{s.error}</p>}
      {s.errors && <ul className="space-y-1 rounded-xl border border-bad/40 bg-bad/5 p-4 text-sm">{s.errors.map((e, i) => <li key={i} className="flex gap-2"><span className="w-14 shrink-0 tabular-nums text-muted">Row {e.row}</span><span><span className="font-mono text-xs">{e.sku}</span> · {e.error}</span></li>)}</ul>}
      {s.preview && (
        <div className="overflow-x-auto rounded-xl border border-line"><table className="w-full text-sm"><thead className="bg-surface2 text-left text-xs text-muted"><tr><th className="px-3 py-2 font-medium">SKU</th><th className="px-3 py-2 text-right font-medium">Now</th><th className="px-3 py-2 text-right font-medium">After</th></tr></thead>
          <tbody className="divide-y divide-line">{s.preview.map((p) => <tr key={p.row}><td className="px-3 py-2 font-mono text-xs">{p.sku}</td><td className="px-3 py-2 text-right tabular-nums text-muted">{p.before}</td><td className={cn("px-3 py-2 text-right font-medium tabular-nums", p.after > p.before ? "text-ok" : p.after < p.before ? "text-warn" : "text-muted")}>{p.after}</td></tr>)}</tbody></table></div>)}
    </form>
  );
}
