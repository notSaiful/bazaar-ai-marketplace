import Link from "next/link";
import { getShopCtx } from "@/lib/seller-shop";
import { categories, listProducts, STATUS_TABS } from "@/modules/seller-catalogue/pg";
import { ProductTable } from "@/components/seller/product-table";
import { EmptyState, PageHeader, btn } from "@/components/ui";
import { Flash } from "@/components/flash";
import { cn } from "@/lib/utils";

export async function RealProducts({ sp }: { sp: Record<string, string> }) {
  const ctx = await getShopCtx("/seller/products");
  const page = Math.max(1, Number(sp.page) || 1), status = STATUS_TABS.some(([k]) => k === sp.status) ? sp.status : "all";
  const [{ rows, total, size, counts }, cats] = await Promise.all([listProducts(ctx.pool, ctx.claims, ctx.shop.id, { q: sp.q, status, page }), categories(ctx.pool, ctx.claims)]);
  const href = (o: Record<string, string | number>) => `/seller/products?${new URLSearchParams({ ...(sp.q ? { q: sp.q } : {}), ...(status !== "all" ? { status } : {}), ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)])) })}`;
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="space-y-6">
      <PageHeader title="Products" sub={`${ctx.shop.name}${ctx.shop.status !== "active" ? ` · shop ${ctx.shop.status}` : ""}`} action={ctx.canEdit ? <div className="flex flex-wrap gap-2"><Link href="/seller/products/import" className={btn("outline")}>Import / export</Link><Link href="/seller/products/new" className={btn("primary")}>Add product</Link></div> : undefined} />
      <Flash sp={sp} />
      {ctx.shop.status === "pending" && <p role="status" className="rounded-xl bg-warn/10 px-4 py-3 text-sm text-warn">Your shop is waiting for approval. You can prepare products now; they can go live once the shop is approved.</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Product status" className="flex flex-wrap gap-2">
          {STATUS_TABS.map(([k, l]) => { const n = k === "all" ? Object.entries(counts).filter(([s]) => s !== "archived").reduce((a, [, v]) => a + v, 0) : counts[k] ?? 0;
            return <Link key={k} href={href({ status: k, page: 1 })} aria-current={status === k ? "page" : undefined} className={cn("inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm transition", status === k ? "border-accent text-accent" : "border-line text-muted hover:text-fg")}>{l}<span className="rounded-full bg-surface2 px-1.5 text-xs tabular-nums">{n}</span></Link>; })}
        </nav>
        <form action="/seller/products" className="flex gap-2" role="search"><input type="hidden" name="status" value={status} /><label className="sr-only" htmlFor="q">Search products</label><input id="q" name="q" defaultValue={sp.q ?? ""} placeholder="Search name or SKU" className="h-9 w-56 rounded-lg border border-line bg-surface px-3 text-sm" /><button className={btn("outline")}>Search</button></form>
      </div>
      {!rows.length ? (
        sp.q || status !== "all" ? <EmptyState emoji="🔎" title="No products match" hint="Try a different search or status." action={<Link href="/seller/products" className={btn("outline")}>Clear filters</Link>} />
        : <EmptyState emoji="📸" title="Add your first product" hint="Create a draft, add photos, set the price and stock, then publish. You can also import many products from a spreadsheet." action={ctx.canEdit ? <div className="flex gap-2"><Link href="/seller/products/new" className={btn("primary")}>Add product</Link><Link href="/seller/products/import" className={btn("outline")}>Import from CSV</Link></div> : undefined} />
      ) : (<>
        <ProductTable rows={rows} cats={cats} canEdit={ctx.canEdit} />
        {pages > 1 && <nav aria-label="Pages" className="flex items-center justify-between text-sm"><span className="text-muted tabular-nums">Page {page} of {pages} · {total} products</span><span className="flex gap-2">{page > 1 && <Link className={btn("outline", "sm")} href={href({ page: page - 1 })}>Previous</Link>}{page < pages && <Link className={btn("outline", "sm")} href={href({ page: page + 1 })}>Next</Link>}</span></nav>}
      </>)}
    </div>
  );
}
