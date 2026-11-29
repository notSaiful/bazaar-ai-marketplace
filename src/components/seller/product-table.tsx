"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { bulkAction } from "@/app/seller/products/editor-actions";
import { Badge, btn, inputCls } from "@/components/ui";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Thumb } from "./thumb";
import type { ProductRow } from "@/modules/seller-catalogue/pg";

const TONE: Record<string, "ok" | "warn" | "bad" | "neutral"> = { live: "ok", draft: "neutral", pending_review: "warn", rejected: "bad", archived: "neutral", flagged: "bad" };
const WORD: Record<string, string> = { live: "Live", draft: "Draft", pending_review: "In review", rejected: "Rejected", archived: "Archived", flagged: "On hold" };

export function ProductTable({ rows, cats, canEdit }: { rows: ProductRow[]; cats: { slug: string; name: string }[]; canEdit: boolean }) {
  const [sel, setSel] = useState<Set<string>>(new Set()); const [op, setOp] = useState("");
  const all = rows.length > 0 && sel.size === rows.length;
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const ids = useMemo(() => [...sel], [sel]);
  return (
    <form action={bulkAction} className="space-y-3">
      {canEdit && sel.size > 0 && (
        <div role="region" aria-label="Bulk actions" className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface/95 p-3 shadow-lg backdrop-blur">
          <span className="text-sm font-medium tabular-nums">{sel.size} selected</span>
          {ids.map((id) => <input key={id} type="hidden" name="ids" value={id} />)}
          <select name="op" value={op} onChange={(e) => setOp(e.target.value)} aria-label="Bulk action" className={cn(inputCls, "h-8 w-auto")}>
            <option value="">Choose an action…</option><option value="publish">Publish</option><option value="unpublish">Take off sale</option><option value="archive">Archive</option><option value="restore">Restore</option><option value="price_percent">Change price by %</option><option value="category">Move to category</option><option value="add_tag">Add a tag</option>
          </select>
          {op === "price_percent" && <label className="flex items-center gap-1 text-sm"><span className="sr-only">Percent</span><input name="percent" inputMode="decimal" placeholder="e.g. -10" className={cn(inputCls, "h-8 w-24 tabular-nums")} required />%</label>}
          {op === "category" && <select name="category" required aria-label="Category" className={cn(inputCls, "h-8 w-auto")}>{cats.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</select>}
          {op === "add_tag" && <input name="tag" placeholder="Tag" required maxLength={30} aria-label="Tag" className={cn(inputCls, "h-8 w-36")} />}
          <button className={btn("primary", "sm")} disabled={!op}>Apply</button>
          <button type="button" onClick={() => setSel(new Set())} className={btn("ghost", "sm")}>Clear</button>
        </div>)}
      <div className="overflow-hidden rounded-xl border border-line">
        <table className="w-full text-sm">
          <thead className="bg-surface2 text-left text-xs text-muted"><tr>
            {canEdit && <th className="w-10 px-3 py-2"><input type="checkbox" aria-label="Select all products on this page" checked={all} onChange={() => setSel(all ? new Set() : new Set(rows.map((r) => r.id)))} className="size-4 accent-[var(--accent)]" /></th>}
            <th className="px-3 py-2 font-medium">Product</th><th className="hidden px-3 py-2 font-medium sm:table-cell">Status</th><th className="hidden px-3 py-2 text-right font-medium md:table-cell">Price</th><th className="px-3 py-2 text-right font-medium">Stock</th>
          </tr></thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.id} className={cn("transition hover:bg-surface2/60", sel.has(r.id) && "bg-accent/5")}>
                {canEdit && <td className="px-3 py-3"><input type="checkbox" checked={sel.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Select ${r.title}`} className="size-4 accent-[var(--accent)]" /></td>}
                <td className="px-3 py-3"><Link href={`/seller/products/${r.id}`} className="group flex items-center gap-3">
                  <Thumb src={r.image} className="size-12 shrink-0" />
                  <span className="min-w-0"><span className="block truncate font-medium group-hover:underline">{r.title}</span><span className="block truncate text-xs text-muted">{r.has_variants ? `${r.variant_count} variant${r.variant_count === 1 ? "" : "s"}` : r.sku || "No SKU"} · {r.category}</span>
                    <span className="mt-1 sm:hidden"><Badge tone={TONE[r.status] ?? "neutral"}>{WORD[r.status] ?? r.status}</Badge></span></span></Link></td>
                <td className="hidden px-3 py-3 sm:table-cell"><Badge tone={TONE[r.status] ?? "neutral"}>{WORD[r.status] ?? r.status}</Badge></td>
                <td className="hidden px-3 py-3 text-right tabular-nums md:table-cell">{r.has_variants ? "from " : ""}{formatINR(r.price)}</td>
                <td className={cn("px-3 py-3 text-right tabular-nums", r.stock === 0 ? "font-medium text-bad" : r.stock <= r.low ? "text-warn" : "")}>{r.stock === 0 ? "Sold out" : r.stock}</td>
              </tr>))}
          </tbody>
        </table>
      </div>
    </form>
  );
}
