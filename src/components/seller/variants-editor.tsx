"use client";
import { useEffect, useMemo, useState } from "react";
import { useSubmit } from "./use-submit";
import { useRouter } from "next/navigation";
import { saveVariantsAction, type ActionState } from "@/app/seller/products/editor-actions";
import { btn, inputCls } from "@/components/ui";
import { cn } from "@/lib/utils";

export interface VOpt { name: string; values: string[] }
export interface VRow { id?: string; sku: string; options: Record<string, string>; price: string; mrp: string; stock: string; status: "active" | "disabled"; hadStock?: number }
const key = (o: Record<string, string>) => JSON.stringify(Object.keys(o).sort().map((k) => [k.toLowerCase(), o[k].toLowerCase()]));
const initials = (v: string) => v.replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase() || "X";

function combos(opts: VOpt[]): Record<string, string>[] {
  const live = opts.filter((o) => o.name.trim() && o.values.length);
  return live.reduce<Record<string, string>[]>((acc, o) => acc.flatMap((a) => o.values.map((v) => ({ ...a, [o.name.trim()]: v }))), [{}]).filter((c) => Object.keys(c).length === live.length && live.length > 0);
}

export function VariantsEditor({ product, baseSku, defaultPrice, defaultMrp, initialOptions, initialRows, canEdit }: { product: string; baseSku: string; defaultPrice: string; defaultMrp: string; initialOptions: VOpt[]; initialRows: VRow[]; canEdit: boolean }) {
  const router = useRouter();
  const [state, onSubmit, pending] = useSubmit<ActionState>(saveVariantsAction, {});
  const [opts, setOpts] = useState<VOpt[]>(initialOptions);
  const [rows, setRows] = useState<VRow[]>(initialRows);
  const [drafts, setDrafts] = useState<string[]>(initialOptions.map(() => ""));
  const [all, setAll] = useState({ price: "", mrp: "", stock: "" });
  useEffect(() => { if (state.ok) router.refresh(); }, [state, router]);
  // After a save the server sends the saved variants (with their ids): adopt them without remounting, so the confirmation stays visible.
  const sig = JSON.stringify([initialOptions, initialRows]);
  const [seenSig, setSeenSig] = useState(sig);
  if (sig !== seenSig) { setSeenSig(sig); setOpts(initialOptions); setRows(initialRows); setDrafts(initialOptions.map(() => "")); }

  function rebuild(next: VOpt[], prev: VRow[] = rows) {
    const byKey = new Map(prev.map((r) => [key(r.options), r])); const used = new Set(prev.map((r) => r.sku.toLowerCase()));
    const out = combos(next).map((c) => {
      const old = byKey.get(key(c)); if (old) return { ...old, options: c };
      const stem = `${baseSku || "SKU"}-${Object.values(c).map(initials).join("-")}`; let sku = stem, n = 2; while (used.has(sku.toLowerCase())) sku = `${stem}-${n++}`; used.add(sku.toLowerCase());
      return { sku, options: c, price: defaultPrice, mrp: defaultMrp, stock: "0", status: "active" as const };
    });
    setRows(out);
  }
  const setOptions = (next: VOpt[]) => { setOpts(next); rebuild(next); };
  const addValue = (i: number) => {
    const raw = drafts[i].split(",").map((s) => s.trim()).filter(Boolean); if (!raw.length) return;
    const have = new Set(opts[i].values.map((v) => v.toLowerCase())); const add = raw.filter((v) => !have.has(v.toLowerCase()) && have.add(v.toLowerCase()) !== undefined);
    setDrafts(drafts.map((d, j) => (j === i ? "" : d)));
    if (add.length) setOptions(opts.map((o, j) => (j === i ? { ...o, values: [...o.values, ...add].slice(0, 30) } : o)));
  };
  const patch = (i: number, p: Partial<VRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const label = (r: VRow) => opts.filter((o) => o.name.trim()).map((o) => r.options[o.name.trim()]).filter(Boolean).join(" / ");
  const total = useMemo(() => rows.filter((r) => r.status === "active").reduce((n, r) => n + (Number(r.stock) || 0), 0), [rows]);
  const err = state.fields ?? {};
  const payload = JSON.stringify({ options: opts.filter((o) => o.name.trim() && o.values.length).map((o) => ({ name: o.name.trim(), values: o.values })), variants: rows });
  const tooMany = rows.length > 100;

  return (
    <section id="variants" className="scroll-mt-24 space-y-5 rounded-xl border border-line bg-surface p-5 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-base font-semibold">Variants</h2><p className="text-sm text-muted">For items that come in sizes, colours or other choices. Each variant has its own SKU, price and stock, and shoppers pick one before adding to the cart.</p></div>
        {rows.length > 0 && <p className="text-sm tabular-nums text-muted">{rows.length} variant{rows.length === 1 ? "" : "s"} · {total} in stock</p>}
      </header>
      <form onSubmit={onSubmit} className="space-y-5" noValidate>
        <input type="hidden" name="product" value={product} /><input type="hidden" name="payload" value={payload} />
        <fieldset disabled={!canEdit || pending} className="min-w-0 space-y-5">
          {opts.map((o, i) => (
            <div key={i} className="space-y-2 rounded-xl border border-line p-4">
              <div className="flex items-end gap-2">
                <label className="flex-1 text-sm"><span className="mb-1 block font-medium">Option {i + 1}</span><input value={o.name} onChange={(e) => { const n = opts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)); setOpts(n); }} onBlur={() => rebuild(opts)} placeholder="Size, Colour, Material…" maxLength={30} className={inputCls} /></label>
                <button type="button" onClick={() => { setOptions(opts.filter((_, j) => j !== i)); setDrafts(drafts.filter((_, j) => j !== i)); }} className={btn("ghost", "sm")} aria-label={`Remove option ${i + 1}`}>Remove</button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {o.values.map((v) => (<span key={v} className="inline-flex items-center gap-1 rounded-full bg-surface2 py-1 pl-3 pr-1 text-sm">{v}<button type="button" aria-label={`Remove ${v}`} onClick={() => setOptions(opts.map((x, j) => (j === i ? { ...x, values: x.values.filter((y) => y !== v) } : x)))} className="grid size-5 place-items-center rounded-full hover:bg-line">✕</button></span>))}
                <input value={drafts[i] ?? ""} onChange={(e) => setDrafts(drafts.map((d, j) => (j === i ? e.target.value : d)))} onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addValue(i); } }} onBlur={() => addValue(i)} placeholder={o.values.length ? "Add another…" : "Type a value and press Enter, e.g. S, M, L"} aria-label={`Add a value to option ${i + 1}`} className={cn(inputCls, "h-8 w-56 text-sm")} />
              </div>
            </div>))}
          {opts.length < 3 && <button type="button" onClick={() => { setOpts([...opts, { name: "", values: [] }]); setDrafts([...drafts, ""]); }} className={btn("outline", "sm")}>+ Add {opts.length ? "another option" : "an option such as Size"}</button>}
          {err.options && <p role="alert" className="text-sm text-bad">{err.options}</p>}
          {tooMany && <p role="alert" className="text-sm text-bad">That makes {rows.length} variants; the limit is 100. Remove a value.</p>}

          {rows.length > 0 && (<>
            <div className="grid gap-2 rounded-xl bg-surface2 p-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
              {([["price", "Price (₹)"], ["mrp", "MRP (₹)"], ["stock", "Stock"]] as const).map(([k, l]) => <label key={k} className="text-xs text-muted">{l} for all<input value={all[k]} onChange={(e) => setAll({ ...all, [k]: e.target.value })} inputMode="decimal" className={cn(inputCls, "mt-1 h-8 tabular-nums")} /></label>)}
              <button type="button" className={btn("secondary", "sm")} onClick={() => { setRows(rows.map((r) => ({ ...r, price: all.price || r.price, mrp: all.mrp || r.mrp, stock: all.stock || r.stock }))); setAll({ price: "", mrp: "", stock: "" }); }}>Apply to all</button>
            </div>
            {/* One card per variant on phones (every field labelled); a table row from tablet width up. */}
            <div role="table" aria-label="Variants" className="overflow-hidden rounded-xl border border-line">
              <div role="row" className="hidden grid-cols-[1.1fr_1.3fr_.8fr_.8fr_.6fr_.6fr] gap-3 bg-surface2 px-3 py-2 text-left text-xs text-muted md:grid">
                {["Variant", "SKU", "Price ₹", "MRP ₹", "Stock", "Selling"].map((h) => <span key={h} role="columnheader" className="font-medium">{h}</span>)}
              </div>
              <div className="divide-y divide-line">
                {rows.map((r, i) => (
                  <div role="row" key={key(r.options)} className={cn("grid grid-cols-2 gap-x-3 gap-y-2 p-3 md:grid-cols-[1.1fr_1.3fr_.8fr_.8fr_.6fr_.6fr] md:items-center", r.status === "disabled" && "opacity-60", err[`variant_${i + 1}`] && "bg-bad/5")}>
                    <div role="cell" className="col-span-2 md:col-span-1"><span className="font-medium">{label(r)}</span>{err[`variant_${i + 1}`] && <p role="alert" className="mt-1 text-xs text-bad">{err[`variant_${i + 1}`]}</p>}</div>
                    <label role="cell" className="col-span-2 text-xs text-muted md:col-span-1"><span className="md:sr-only">SKU</span><input value={r.sku} onChange={(e) => patch(i, { sku: e.target.value })} aria-label={`SKU for ${label(r)}`} maxLength={40} className={cn(inputCls, "mt-1 h-8 font-mono text-xs md:mt-0")} /></label>
                    <label role="cell" className="text-xs text-muted"><span className="md:sr-only">Price ₹</span><input value={r.price} onChange={(e) => patch(i, { price: e.target.value })} inputMode="decimal" aria-label={`Price for ${label(r)}`} className={cn(inputCls, "mt-1 h-8 tabular-nums md:mt-0")} /></label>
                    <label role="cell" className="text-xs text-muted"><span className="md:sr-only">MRP ₹</span><input value={r.mrp} onChange={(e) => patch(i, { mrp: e.target.value })} inputMode="decimal" aria-label={`MRP for ${label(r)}`} className={cn(inputCls, "mt-1 h-8 tabular-nums md:mt-0")} /></label>
                    <label role="cell" className="text-xs text-muted"><span className="md:sr-only">Stock</span><input value={r.stock} onChange={(e) => patch(i, { stock: e.target.value })} inputMode="numeric" aria-label={`Stock for ${label(r)}`} className={cn(inputCls, "mt-1 h-8 tabular-nums md:mt-0")} /></label>
                    <label role="cell" className="flex cursor-pointer items-center gap-2 self-end text-xs text-muted md:self-auto"><input type="checkbox" checked={r.status === "active"} onChange={(e) => patch(i, { status: e.target.checked ? "active" : "disabled" })} className="size-4 accent-[var(--accent)]" /><span>{r.status === "active" ? "Selling" : "Off"}</span></label>
                  </div>))}
              </div>
            </div>
            <p className="text-xs text-muted">Changing a stock number here is recorded as a correction in the stock history. Use Inventory for restocks and write-offs so each carries a reason.</p>
          </>)}
        </fieldset>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role={state.error ? "alert" : "status"} className={cn("text-sm", state.error ? "text-bad" : "text-ok")}>{pending ? "Saving…" : state.fields && Object.keys(state.fields).length ? "Fix the highlighted items and save again." : state.error ?? state.message ?? ""}</p>
          {canEdit && <div className="flex gap-2">
            {(initialRows.length > 0 || rows.length > 0) && <button type="button" className={btn("ghost")} onClick={() => { if (confirm("Remove all variants and make this a simple product again? Variants that have been ordered are kept in your order history.")) { setOpts([]); setRows([]); setDrafts([]); } }}>Make a simple product</button>}
            <button disabled={pending || tooMany || (opts.length > 0 && rows.length === 0 && !state.ok)} className={btn("primary")}>Save variants</button></div>}
        </div>
      </form>
    </section>
  );
}
