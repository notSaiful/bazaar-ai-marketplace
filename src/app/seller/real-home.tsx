import Link from "next/link";
import { getShopCtx } from "@/lib/seller-shop";
import { overview } from "@/modules/seller-portal/pg";
import { formatINR } from "@/lib/money";
import { Flash } from "@/components/flash";
import { Badge, Stat, btn } from "@/components/ui";

/** Seller Portal overview for a real shop: counts and money come from the database as the signed-in member. Nothing here is sample data. */
export async function RealSellerHome({ sp }: { sp: Record<string, string> }) {
  const { pool, claims, shop, canEdit } = await getShopCtx("/seller");
  const o = await overview(pool, claims, shop.id);
  const toHandle = (o.orders.placed ?? 0) + (o.orders.accepted ?? 0) + (o.orders.packed ?? 0);
  const tile = "group block rounded-xl border-2 border-ink p-6 transition hover:-translate-y-0.5";
  const live = o.products.live ?? 0, review = o.products.pending_review ?? 0, drafts = o.products.draft ?? 0;
  return (
    <div className="space-y-10">
      <Flash sp={sp} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-sm text-muted">{shop.role === "owner" ? "You own this shop" : `You are a ${shop.role}`}</p><h1 className="text-3xl">{shop.name}</h1><p className="mt-2 text-sm">Shop status: <Badge tone={shop.status === "active" ? "ok" : shop.status === "pending" ? "warn" : "bad"}>{shop.status}</Badge></p></div>
        {canEdit && shop.status === "active" && <Link href="/seller/products/new" className={btn("primary", "lg")}>Add a product</Link>}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Link href="/seller/orders" className={`${tile} ${toHandle > 0 ? "field-gulabi" : "bg-surface"}`}><div className="text-sm font-semibold">Orders to handle</div><div className="mt-2 font-display text-6xl leading-none tabular-nums">{toHandle}</div></Link>
        <Link href="/seller/earnings" className={`${tile} field-sun`}><div className="text-sm font-semibold">Ready for payout</div><div className="mt-2 font-display text-5xl leading-none tabular-nums">{formatINR(o.money.ready)}</div></Link>
        <Link href="/seller/earnings" className={`${tile} field-peacock`}><div className="text-sm font-semibold">Total sales</div><div className="mt-2 font-display text-5xl leading-none tabular-nums">{formatINR(o.money.gross)}</div></Link>
      </div>
      <section aria-label="Catalogue" className="grid gap-4 sm:grid-cols-4">
        <Stat label="Live products" value={live} />
        <Stat label="In review" value={review} tone={review ? "warn" : undefined} />
        <Stat label="Drafts" value={drafts} />
        <Stat label="Low or out of stock" value={o.lowStock} tone={o.lowStock ? "bad" : undefined} hint={o.lowStock ? <Link href="/seller/inventory?filter=attention" className="underline">Open inventory</Link> : undefined} />
      </section>
      {live + review + drafts === 0 && <p className="rounded-xl border-2 border-dashed border-ink p-6 text-sm">No products yet. {shop.status === "active" ? <>Start with <Link href="/seller/products/new" className="font-semibold underline">your first product</Link>, or <Link href="/seller/products/import" className="font-semibold underline">import a CSV</Link>.</> : "You can add products while your shop waits for approval; they go live after it is approved."}</p>}
    </div>
  );
}
