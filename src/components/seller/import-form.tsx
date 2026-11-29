"use client";
import { useActionState, useRef, useState } from "react";
import Link from "next/link";
import { importProductsAction, type ActionState } from "@/app/seller/products/editor-actions";
import type { ImportReport } from "@/modules/seller-catalogue/pg";
import { btn } from "@/components/ui";
import { cn } from "@/lib/utils";

type S = ActionState & { report?: ImportReport };
export function ImportForm() {
  const [state, action, pending] = useActionState<S, FormData>(importProductsAction, {});
  const [name, setName] = useState(""); const [mode, setMode] = useState<"check" | "apply">("check"); const form = useRef<HTMLFormElement>(null);
  const r = state.report;
  return (
    <form ref={form} action={action} className="space-y-4">
      <input type="hidden" name="mode" value={mode} />
      <label className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed border-line px-4 py-8 text-center transition hover:border-accent">
        <span className="text-sm font-medium">{name || "Choose a CSV file"}</span><span className="text-xs text-muted">Up to 500 rows, 2 MB</span>
        <input type="file" name="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => { setName(e.target.files?.[0]?.name ?? ""); setMode("check"); }} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" onClick={() => setMode("check")} disabled={pending || !name} className={btn("outline")}>{pending && mode === "check" ? "Checking…" : "Check file"}</button>
        {r?.ok && !state.message && <button type="submit" onClick={() => setMode("apply")} disabled={pending} className={btn("primary")}>Import {r.created} product{r.created === 1 ? "" : "s"}</button>}
        <span role="status" className="text-sm text-ok">{state.message}</span>
      </div>
      {state.error && !r && <p role="alert" className="text-sm text-bad">{state.error}</p>}
      {r && (
        <div className={cn("space-y-3 rounded-xl border p-4 text-sm", r.ok ? "border-ok/40 bg-ok/5" : "border-bad/40 bg-bad/5")} aria-live="polite">
          {r.ok ? <p className="font-medium">{state.message ? state.message : `Looks good: ${r.created} product${r.created === 1 ? "" : "s"} from ${r.rows} row${r.rows === 1 ? "" : "s"} are ready to import.`}</p> : <p className="font-medium text-bad">{state.error}</p>}
          {r.errors.length > 0 && <ul className="space-y-1">{r.errors.map((e, i) => <li key={i} className="flex gap-2"><span className="w-16 shrink-0 tabular-nums text-muted">Line {e.line}</span><span>{e.message}</span></li>)}</ul>}
          {r.ok && r.products.length > 0 && <ul className="max-h-48 space-y-1 overflow-auto text-muted">{r.products.map((p, i) => <li key={i}>{p.title}{p.variants ? ` · ${p.variants} variants` : ""}</li>)}</ul>}
          {state.message && <Link href="/seller/products?status=draft" className={btn("primary")}>Review the drafts</Link>}
        </div>)}
    </form>
  );
}
