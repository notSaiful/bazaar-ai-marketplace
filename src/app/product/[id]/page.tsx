import Link from "next/link";
import { ZoomableImage } from "@/components/zoomable-image";
import { StickyBuyBar } from "@/components/sticky-buy-bar";
import { RecentlyViewed, RecordView } from "@/components/recently-viewed";
import { ShareButton } from "@/components/share-button";
import { CompareButton } from "@/components/compare";
import { DeliveryCheck } from "@/components/delivery-check";
import { notFound } from "next/navigation";
import { getCatalogue, viewerOwns } from "@/modules/catalogue";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { RealReviewForm } from "@/components/real-review-form";
import { liveProducts as demoLive, priceCart } from "@/lib/store";
import { goesWellWith } from "@/lib/suggest";
import { accountName, getSession } from "@/lib/session";
import { ReviewsSection } from "@/components/reviews";
import { Stars } from "@/components/stars";
import { formatINR } from "@/lib/money";
import { artUrl } from "@/lib/utils";
import { AddToCart } from "@/components/cart";
import { VariantBuyBox } from "@/components/variant-buy-box";
import { StockBadge } from "@/components/stock-badge";
import { ProductArt, Breadcrumbs, makerBand } from "@/components/ui";
import { ProductGallery } from "@/components/product-gallery";
import { ProductCard } from "@/components/product-card";
import { CATEGORIES } from "@/lib/catalog";
import { PHOTO_CREDITS, licenseLabel } from "@/lib/catalog";
import { DICT, t, tn } from "@/lib/i18n";

type P = Promise<{ id: string }>;
export async function generateMetadata({ params }: { params: P }) {
  const p = await (await getCatalogue()).getProduct((await params).id);
  const { lang } = await getSession();
  const hi = lang === "hi";
  return { title: (hi ? p?.titleHi : p?.title) ?? t("shop.product.meta", lang), description: hi ? p?.descriptionHi : p?.description };
}

export default async function ProductPage({ params }: { params: P }) {
  const { id } = await params;
  const s = await getSession();
  const cat = await getCatalogue();
  const p = await cat.getProduct(id);
  if (!p) notFound();
  const owner = await viewerOwns(p.sellerId);
  if (!cat.isVisible(p) && !owner) notFound();
  const seller = await cat.getSeller(p.sellerId);
  if (!seller) notFound();
  const real = authMode() === "supabase";
  const signedIn = real ? !!(await getAuth()).user : false;
  const demo = authMode() === "demo"; // demo-store features (compare, demo review form) exist only in demo mode
  const credit = PHOTO_CREDITS[p.id];
  const catRow = CATEGORIES.find((c) => c.slug === p.category);
  const catLabel = catRow ? (s.lang === "hi" ? catRow.nameHi : catRow.name) : p.category;
  const everyone = await cat.liveProducts();
  const moreFromMaker = everyone.filter((x) => x.sellerId === p.sellerId && x.id !== p.id).slice(0, 4);
  const alsoLike = everyone.filter((x) => x.category === p.category && x.sellerId !== p.sellerId && x.id !== p.id).slice(0, 4);
  const reviews = cat.publicReviews(p);
  const ratingCount = p.ratingCount ?? reviews.length;
  const jsonLd = {
    "@context": "https://schema.org", "@type": "Product", name: p.title, description: p.description,
    offers: p.hasVariants && p.variants?.length
      ? { "@type": "AggregateOffer", priceCurrency: "INR", lowPrice: Math.min(...p.variants.map((v) => v.price)) / 100, highPrice: Math.max(...p.variants.map((v) => v.price)) / 100, offerCount: p.variants.length, availability: p.stock > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock" }
      : { "@type": "Offer", priceCurrency: "INR", price: p.price / 100, availability: p.stock > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock" },
    ...(ratingCount > 0 ? { aggregateRating: { "@type": "AggregateRating", ratingValue: p.rating, reviewCount: ratingCount } } : {}),
    review: reviews.slice(0, 5).map((r) => ({ "@type": "Review", author: { "@type": "Person", name: r.author }, reviewRating: { "@type": "Rating", ratingValue: r.stars }, reviewBody: r.text, ...(r.at ? { datePublished: r.at.slice(0, 10) } : {}) })),
  };
  // Product and review text is untrusted: escape "<" so it can never close the script tag.
  const ld = JSON.stringify(jsonLd).replace(/</g, "\\u003c");
  const L = s.lang;
  const hi = L === "hi";
  const statusLabel = hi && DICT[`status.${p.status}`] ? t(`status.${p.status}`, L) : p.status;
  const related = demo && cat.isVisible(p) ? goesWellWith(p, demoLive()) : [];
  // Same delivery estimate the cart and checkout show (read-only pricing of this one item).
  const etaAt = demo && p.stock > 0 ? priceCart([{ productId: p.id, qty: 1 }]).groups[0]?.etaAt : undefined;
  const eta = etaAt ? new Date(etaAt).toLocaleDateString(hi ? "hi-IN-u-nu-latn" : "en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : null;
  return (
    <div className="space-y-16">
    <div className="space-y-6">
    <Breadcrumbs items={[{ label: hi ? "होम" : "Home", href: "/" }, { label: catLabel, href: `/search?category=${p.category}` }, { label: hi ? p.titleHi : p.title }]} />
    <div data-fly-root className="grid grid-cols-1 gap-10 md:grid-cols-2 md:items-start">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld }} />
      {p.images && p.images.length > 1 ? (
        <div className="field-sun rounded-xl border-2 border-ink p-3 sm:p-5 md:sticky md:top-24 md:self-start"><ProductGallery images={p.images} alt={hi ? p.titleHi : p.title} title={hi ? p.titleHi : p.title} /></div>
      ) : (
      <figure className="field-sun rounded-xl border-2 border-ink p-3 sm:p-5 md:sticky md:top-24 md:self-start">
        <div className="relative overflow-hidden rounded-xl border-2 border-ink bg-surface2"><ZoomableImage src={artUrl(p)} title={hi ? p.titleHi : p.title} /><ProductArt src={artUrl(p)} alt={p.title} eager sizes="(min-width: 1280px) 580px, (min-width: 768px) 45vw, 100vw" className="aspect-square" /></div>
        {credit && p.image === `/products/${p.id}.jpg` && (
          <figcaption className="mt-3 text-xs">
            {t("shop.product.photo", L)} <a href={credit.source} target="_blank" rel="noopener noreferrer" className="underline">{credit.creator || t("shop.unknown", L)}</a>, <a href={credit.licenseUrl} target="_blank" rel="noopener noreferrer" className="underline">{licenseLabel(credit.license)}</a>. {t("shop.product.illustrative", L)}
          </figcaption>
        )}
      </figure>
      )}
      <div className="space-y-6 md:pt-4">
        {!cat.isVisible(p) && <p className="rounded-xl bg-warn/15 px-4 py-2 text-sm text-warn">{t("shop.product.preview", L, { status: statusLabel })}</p>}
        <div>
          <Link href={`/store/${seller.id}`} className="inline-block rounded-full bg-surface2 px-3 py-1 text-sm font-semibold hover:bg-sun hover:text-sun-fg">{seller.name} · {seller.city}</Link>
          <h1 className="mt-3 text-4xl leading-[1.05] sm:text-5xl" lang={hi ? "hi" : undefined}>{hi ? p.titleHi : p.title}</h1>
          {(hi ? p.title : p.titleHi) !== (hi ? p.titleHi : p.title) && <p className="text-muted" lang={hi ? "en" : "hi"}>{hi ? p.title : p.titleHi}</p>}
          {ratingCount > 0 && (
            <a href="#reviews" className="mt-2 inline-flex items-center gap-2 text-sm text-muted hover:text-fg">
              <Stars value={p.rating} label={false} lang={L} /> <span className="font-medium text-fg">{p.rating.toFixed(1)}</span> · {tn(ratingCount, "shop.rating.one", "shop.rating.many", L)} · {tn(reviews.length, "shop.review.one", "shop.review.many", L)}
            </a>
          )}
        </div>
        {p.hasVariants && p.variants?.length && p.options?.length ? (
          <VariantBuyBox id={p.id} title={hi ? p.titleHi : p.title} options={p.options} variants={p.variants} threshold={p.lowStockThreshold} path={`/product/${p.id}`} />
        ) : (<>
          <div className="flex items-center gap-4"><span className="tag px-3 py-1 font-display text-4xl tabular-nums">{formatINR(p.price)}</span><StockBadge id={p.id} initial={p.stock} threshold={p.lowStockThreshold} /></div>
          <div id="buy-box" className="flex gap-2">
            <AddToCart id={p.id} stock={p.stock} className="h-12 flex-1" />
            <ShareButton path={`/product/${p.id}`} title={hi ? p.titleHi : p.title} />
          </div>
        </>)}
        {eta && s.role === "customer" && demo && <DeliveryCheck eta={eta} />}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="pt-2 text-sm text-muted">{t("shop.product.delivery", L, { city: seller.city })}</p>
          {demo && s.role === "customer" && <CompareButton item={{ id: p.id, title: p.title, titleHi: p.titleHi, image: artUrl(p) }} />}
        </div>
        <section className="space-y-2 border-t border-line pt-6"><p className="leading-relaxed" lang={hi ? "hi" : undefined}>{hi ? p.descriptionHi : p.description}</p>{(hi ? p.description : p.descriptionHi) !== (hi ? p.descriptionHi : p.description) && <p className="text-sm leading-relaxed text-muted" lang={hi ? "en" : "hi"}>{hi ? p.description : p.descriptionHi}</p>}</section>
        {Object.keys(p.attributes).length > 0 && (
          <section aria-label={t("shop.product.details", L)} className="border-t border-line pt-6">
            <h2 className="mb-3 font-display text-2xl">{t("shop.product.details", L)}</h2>
            <dl className="divide-y divide-line border-y border-line text-sm">{Object.entries(p.attributes).map(([k, v]) => <div key={k} className="grid grid-cols-[9rem_1fr] gap-4 py-2.5"><dt className="text-muted">{k}</dt><dd>{v}</dd></div>)}</dl>
          </section>)}
        <Link href={`/store/${seller.id}`} className={`${makerBand(seller.id)} group flex items-center gap-4 rounded-xl border-2 border-ink p-4 transition hover:brightness-110`}>
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-surface font-display text-xl text-fg">{seller.name.charAt(0)}</span>
          <span className="min-w-0 flex-1"><span className="block text-xs font-bold">{hi ? "कारीगर" : "Made by"}</span><span className="block truncate font-display text-xl leading-tight">{seller.name}</span><span className="block truncate text-sm">{seller.city}{seller.tagline ? ` · ${seller.tagline}` : ""}</span></span>
          <span className="shrink-0 rounded-full bg-surface px-3 py-1.5 text-sm font-bold text-fg">{hi ? "दुकान देखें" : "Visit shop"} →</span>
        </Link>
      </div>
    </div>
    </div>
    {!(p.hasVariants && p.variants?.length && p.options?.length) && <StickyBuyBar targetId="buy-box" id={p.id} stock={p.stock} price={formatINR(p.price)} title={hi ? p.titleHi : p.title} />}
    {related.length > 0 && (
      <section aria-labelledby="related-title" className="space-y-4">
        <h2 id="related-title" className="mb-5 border-b-2 border-ink pb-3 font-display text-3xl">{t("browse.related.title", L)}</h2>
        <div className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-4">{related.map((q) => <ProductCard key={q.id} p={q} lang={L} defer />)}</div>
      </section>
    )}
    <RecordView item={{ id: p.id, title: p.title, titleHi: p.titleHi, image: artUrl(p) }} />
    {[[moreFromMaker, hi ? `${seller.name} से और` : `More from ${seller.name}`], [alsoLike, hi ? "ये भी पसंद आ सकते हैं" : "You may also like"]].map(([list, title]) => (list as typeof moreFromMaker).length > 0 && (
      <section key={String(title)} aria-label={String(title)}>
        <h2 className="mb-5 border-b-2 border-ink pb-3 font-display text-3xl">{String(title)}</h2>
        <div className="grid grid-cols-2 gap-x-4 gap-y-8 lg:grid-cols-4">{(list as typeof moreFromMaker).map((x) => <ProductCard key={x.id} p={x} seller={undefined} lang={L} defer />)}</div>
      </section>))}
    <ReviewsSection form={real ? (signedIn ? <RealReviewForm productId={p.id} /> : <p className="rounded-xl border border-line p-5 text-sm text-muted"><a href={`/login?next=/product/${p.id}`} className="text-fg underline">Sign in</a> to review products you have bought.</p>) : undefined} p={p} canReview={demo && s.role === "customer" && cat.isVisible(p)} mine={p.reviews.find((r) => r.customerId === s.customerId)} defaultName={s.role === "customer" ? accountName(s.role, s.sellerId) : ""} lang={L} />
    <RecentlyViewed exclude={p.id} />
    </div>
  );
}
