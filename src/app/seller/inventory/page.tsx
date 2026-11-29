import Link from "next/link";
import { notFound } from "next/navigation";
import { authMode } from "@/lib/auth/config";
import { getShopCtx } from "@/lib/seller-shop";
import { forecast, inventoryOverview } from "@/modules/seller-catalogue/pg";
import { AdjustForm } from "@/components/seller/adjust-form";
import { InventoryImport } from "@/components/seller/inventory-import";
import { Badge, Card, EmptyState, PageHeader, btn } from "@/components/ui";
import { Flash } from "@/components/flash";
import { cn } from "@/lib/utils";

export const metadata = { title: "Inventory" };
const FILTERS = [["all", "All"], ["attention", "Needs attention"], ["low", "Low"], ["out", "Sold out"]] as const;
const VIEWS = [["stock", "Stock"], ["forecast", "Forecast"], ["import", "Import & export"]] as const;

export default async function Inventory({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  if (authMode() !== "supabase") notFound();
  const sp = await searchParams; const ctx = await getShopCtx("/seller/inventory");
  const view = VIEWS.some(([k]) => k === sp.view) ? sp.view : "stock"; const filter = FILTERS.some(([k]) => k === sp.filter) ? sp.filter : "all"; const page = Math.max(1, Number(sp.page) || 1);
  const q = (o: Record<string, string | number>) => `/seller/inventory?${new URLSearchParams({ ...(view !== "stock" ? { view } : {}), ...(sp.q ? { q: sp.q } : {}), ...(filter !== "all" ? { filter } : {}), ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)])) })}`;
  return (
    <div className="space-y-6">
      <PageHeader title="Inventory" sub={ctx.shop.name} />
      <Flash sp={sp} />
      <nav aria-label="Inventory views" className="flex gap-1 border-b border-line">{VIEWS.map(([k, l]) => <Link key={k} href={`/seller/inventory${k === "stock" ? "" : `?view=${k}`}`} aria-current={view === k ? "page" : undefined} className={cn("-mb-px border-b-2 px-4 py-2.5 text-sm transition", view === k ? "border-accent font-medium" : "border-transparent text-muted hover:text-fg")}>{l}</Link>)}</nav>
      {view === "stock" && <Stock ctx={ctx} sp={sp} filter={filter} page={page} q={q} />}
      {view === "forecast" && <Forecast ctx={ctx} />}
      {view === "import" && (
        <div className="space-y-6">
          <Card className="space-y-3 p-5 sm:p-6"><h2 className="text-base font-semibold">Export</h2><p className="text-sm text-muted">A spreadsheet of every item with its SKU and current stock, in the same format you can edit and upload back.</p>
            <div className="flex flex-wrap gap-2"><a href="/api/seller/export/inventory" download className={btn("outline")}>Download stock (CSV)</a><a href="/api/seller/export/inventory-template" download className={btn("ghost")}>Blank template</a></div></Card>
          <Card className="space-y-4 p-5 sm:p-6"><h2 className="text-base font-semibold">Update stock from a file</h2>
            <p className="text-sm text-muted">Each row names a SKU and either sets its count or adds/removes units. Check the file first: nothing changes until you apply, and if any row has a problem, none are applied.</p>
            <InventoryImport /></Card>
        </div>)}
    </div>
  );
}

async function Stock({ ctx, sp, filter, page, q }: { ctx: Awaited<ReturnType<typeof getShopCtx>>; sp: Record<string, string>; filter: string; page: number; q: (o: Record<string, string | number>) => string }) {
  const { rows, total, size, summary } = await inventoryOverview(ctx.pool, ctx.claims, ctx.shop.id, { q: sp.q, filter, page });
  const pages = Math.max(1, Math.ceil(total / size)); const back = q({ page });
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        {[["Items you stock", summary.total, "all", ""], ["Running low", summary.low, "low", "text-warn"], ["Sold out", summary.out, "out", "text-bad"]].map(([l, n, f, tone]) => (
          <Link key={String(l)} href={q({ filter: String(f), page: 1 })} className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent"><div className="text-sm text-muted">{l}</div><div className={cn("text-3xl font-semibold tabular-nums", Number(n) > 0 && tone)}>{n}</div></Link>))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Stock filter" className="flex flex-wrap gap-2">{FILTERS.map(([k, l]) => <Link key={k} href={q({ filter: k, page: 1 })} aria-current={filter === k ? "page" : undefined} className={cn("rounded-full border px-3.5 py-1.5 text-sm transition", filter === k ? "border-accent text-accent" : "border-line text-muted hover:text-fg")}>{l}</Link>)}</nav>
        <form action="/seller/inventory" role="search" className="flex gap-2"><input type="hidden" name="filter" value={filter} /><label className="sr-only" htmlFor="iq">Search inventory</label><input id="iq" name="q" defaultValue={sp.q ?? ""} placeholder="Search name, SKU or variant" className="h-9 w-60 rounded-lg border border-line bg-surface px-3 text-sm" /><button className={btn("outline")}>Search</button></form>
      </div>
      {!rows.length ? <EmptyState emoji="📦" title={sp.q || filter !== "all" ? "Nothing matches" : "No stock to track yet"} hint={sp.q || filter !== "all" ? "Try another search or filter." : "Add a product and set its opening stock. Variants are tracked one by one."} action={<Link href={sp.q || filter !== "all" ? "/seller/inventory" : "/seller/products/new"} className={btn("outline")}>{sp.q || filter !== "all" ? "Clear filters" : "Add a product"}</Link>} /> : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
          {rows.map((r) => (
            <li key={`${r.product_id}-${r.variant_id}`}>
              <details className="group">
                <summary className="grid cursor-pointer list-none grid-cols-[1fr_auto] items-center gap-3 p-4 transition hover:bg-surface2/60 sm:grid-cols-[1fr_5rem_5rem_5rem_5.5rem] [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0"><span className="block truncate font-medium">{r.title}{r.variant_label ? <span className="font-normal text-muted"> · {r.variant_label}</span> : null}</span><span className="block truncate font-mono text-xs text-muted">{r.sku ?? "No SKU"}</span></span>
                  <span className="hidden text-right sm:block"><span className="block text-[11px] uppercase tracking-wide text-muted">Available</span><span className={cn("text-lg font-semibold tabular-nums", r.level === "out" ? "text-bad" : r.level === "low" ? "text-warn" : "")}>{r.available}</span></span>
                  <span className="hidden text-right sm:block"><span className="block text-[11px] uppercase tracking-wide text-muted">Reserved</span><span className="tabular-nums" title="Held by checkouts that are not paid yet. They return to available if the customer does not pay.">{r.reserved}</span></span>
                  <span className="hidden text-right sm:block"><span className="block text-[11px] uppercase tracking-wide text-muted">To ship</span><span className="tabular-nums" title="In paid orders you have not shipped yet">{r.committed}</span></span>
                  <span className="flex items-center justify-end gap-2"><span className="text-lg font-semibold tabular-nums sm:hidden">{r.available}</span><Badge tone={r.level === "out" ? "bad" : r.level === "low" ? "warn" : "ok"}>{r.level === "out" ? "Sold out" : r.level === "low" ? "Low" : "In stock"}</Badge></span>
                </summary>
                <div className="space-y-3 border-t border-line bg-surface p-4">
                  <p className="text-sm text-muted sm:hidden tabular-nums">{r.reserved} reserved · {r.committed} to ship</p>
                  <AdjustForm product={r.product_id} variant={r.variant_id} available={r.available} threshold={r.threshold} back={back} canEdit={ctx.canEdit} />
                  <div className="flex flex-wrap gap-2"><Link className={btn("outline", "sm")} href={`/seller/inventory/history?product=${r.product_id}${r.variant_id ? `&variant=${r.variant_id}` : ""}`}>Stock history</Link><Link className={btn("ghost", "sm")} href={`/seller/products/${r.product_id}`}>Open product</Link></div>
                </div>
              </details>
            </li>))}
        </ul>)}
      {pages > 1 && <nav aria-label="Pages" className="flex items-center justify-between text-sm"><span className="text-muted tabular-nums">Page {page} of {pages}</span><span className="flex gap-2">{page > 1 && <Link className={btn("outline", "sm")} href={q({ page: page - 1 })}>Previous</Link>}{page < pages && <Link className={btn("outline", "sm")} href={q({ page: page + 1 })}>Next</Link>}</span></nav>}
    </div>
  );
}

async function Forecast({ ctx }: { ctx: Awaited<ReturnType<typeof getShopCtx>> }) {
  const rows = await forecast(ctx.pool, ctx.claims, ctx.shop.id, 30);
  const soon = rows.filter((r) => r.days_of_cover !== null && r.days_of_cover < 21 && r.suggested_reorder > 0);
  return (
    <div className="space-y-5">
      <p className="max-w-2xl text-sm text-muted">Based on what actually sold in the last 30 days (paid orders that were not cancelled or refunded). It estimates how long your stock will last and how much to reorder to cover your supplier lead time plus two weeks. It improves as you sell: items with no recent sales show no estimate.</p>
      {soon.length > 0 && <Card className="space-y-2 p-5"><h2 className="text-base font-semibold">Reorder soon</h2><ul className="space-y-1.5 text-sm">{soon.slice(0, 8).map((r) => <li key={`${r.product_id}-${r.variant_id}`} className="flex flex-wrap justify-between gap-2"><span>{r.title}{r.variant_label ? ` · ${r.variant_label}` : ""}</span><span className="tabular-nums text-muted">{r.available} left · about {Math.round(r.days_of_cover!)} days · order {r.suggested_reorder}</span></li>)}</ul></Card>}
      {!rows.length ? <EmptyState emoji="📈" title="Nothing to forecast yet" hint="Once you have products with sales, expected cover and reorder suggestions appear here." /> : (
        <div className="overflow-x-auto rounded-xl border border-line"><table className="w-full min-w-[640px] text-sm"><thead className="bg-surface2 text-left text-xs text-muted"><tr><th className="px-3 py-2 font-medium">Item</th><th className="px-3 py-2 text-right font-medium">Available</th><th className="px-3 py-2 text-right font-medium">Sold (30 days)</th><th className="px-3 py-2 text-right font-medium">Per day</th><th className="px-3 py-2 text-right font-medium">Days of cover</th><th className="px-3 py-2 text-right font-medium">Suggested order</th></tr></thead>
          <tbody className="divide-y divide-line">{rows.map((r) => <tr key={`${r.product_id}-${r.variant_id}`}><td className="px-3 py-2"><span className="font-medium">{r.title}</span>{r.variant_label && <span className="text-muted"> · {r.variant_label}</span>}</td><td className="px-3 py-2 text-right tabular-nums">{r.available}</td><td className="px-3 py-2 text-right tabular-nums">{r.units_sold}</td><td className="px-3 py-2 text-right tabular-nums">{r.per_day.toFixed(2)}</td><td className={cn("px-3 py-2 text-right tabular-nums", r.days_of_cover !== null && r.days_of_cover < 14 && "font-medium text-warn")}>{r.days_of_cover === null ? "–" : Math.round(r.days_of_cover)}</td><td className="px-3 py-2 text-right tabular-nums">{r.suggested_reorder || "–"}</td></tr>)}</tbody></table></div>)}
    </div>
  );
}
