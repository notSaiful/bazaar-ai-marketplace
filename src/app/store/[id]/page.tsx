import Link from "next/link";
import { notFound } from "next/navigation";
import { Clapperboard } from "lucide-react";
import { feedAds, getProduct, getSeller, liveProducts } from "@/lib/store";
import { artUrl, productGrid } from "@/lib/utils";
import { getSession } from "@/lib/session";
import { t, tn } from "@/lib/i18n";
import { ProductCard } from "@/components/product-card";
import { EmptyState } from "@/components/ui";

export default async function StorePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const seller = getSeller(id);
  const s = await getSession();
  if (!seller || (seller.status !== "active" && s.role === "customer")) notFound();
  const prods = liveProducts().filter((p) => p.sellerId === id);
  const hi = s.lang === "hi";
  // This shop's live Samples ads, newest first; each opens the feed filtered to the shop, at that ad.
  const ads = feedAds()
    .filter((a) => a.sellerId === id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .flatMap((a) => { const p = getProduct(a.productId); return p ? [{ a, p, title: hi ? p.titleHi : p.title }] : []; });
  return (
    <div className="space-y-10">
      <header className="flex items-center gap-4 sm:gap-6">
        <span aria-hidden className="grid size-16 shrink-0 place-items-center rounded-2xl text-3xl shadow-soft sm:size-20 sm:text-4xl" style={{ background: `hsl(${seller.hue} 70% 92%)` }}>{seller.emoji}</span>
        <div className="min-w-0">
          <h1 className="text-[28px] font-semibold leading-tight tracking-tight sm:text-4xl">{seller.name}</h1>
          <p className="mt-1 text-muted">{seller.tagline}</p>
          <p className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted">
            <span>{seller.city}</span>
            {seller.rating > 0 && <><span aria-hidden>·</span><span><span aria-hidden>★ </span>{seller.rating.toFixed(1)}</span></>}
            <span aria-hidden>·</span>
            <span>{tn(prods.length, "browse.shop.products.one", "browse.shop.products.many", s.lang)}</span>
          </p>
        </div>
      </header>
      {ads.length > 0 && (
        <section aria-labelledby="shop-ads" className="space-y-3">
          <h2 id="shop-ads" className="flex items-center gap-2 text-base font-semibold tracking-tight"><Clapperboard className="size-4" aria-hidden />{t("samples.shopAds", s.lang, { shop: seller.name })}</h2>
          <ul className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
            {ads.map(({ a, p, title }) => (
              <li key={a.id} className="w-28 shrink-0 sm:w-32">
                <Link prefetch={false} href={`/samples?shop=${id}&ad=${a.id}`} aria-label={t("samples.watch", s.lang, { title })} className="group relative block aspect-[9/16] overflow-hidden rounded-xl bg-black">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={a.poster ?? artUrl(p)} alt="" width={432} height={768} loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-500 group-hover:scale-105" />
                  <span aria-hidden className="absolute inset-x-0 bottom-0 line-clamp-2 bg-gradient-to-t from-black/85 to-transparent p-2 pt-6 text-xs font-medium leading-snug text-white">{title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {prods.length ? <div className={productGrid}>{prods.map((p, i) => <ProductCard key={p.id} p={p} lang={s.lang} eager={i < 2} defer={i >= 4} />)}</div> : <EmptyState title={t("shop.noProducts", s.lang)} />}
    </div>
  );
}
