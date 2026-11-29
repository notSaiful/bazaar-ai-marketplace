import Link from "next/link";
import { QuickViewButton } from "./quick-view";
import type { Product } from "@/lib/types";
import { formatINR } from "@/lib/money";
import { t } from "@/lib/i18n";
import { artUrl, cn } from "@/lib/utils";
import { AddToCart } from "./cart";
import { ProductArt } from "./ui";
import { HeartButton } from "./wishlist";
import { DeferredArt } from "./deferred-art";

/** `defer` mounts the photo only near the viewport (use for cards past the first row). */
export function ProductCard({ p, seller, lang = "en", why, eager, defer }: { p: Product; seller?: { name: string; emoji: string; hue: number }; lang?: "en" | "hi"; why?: string[]; eager?: boolean; defer?: boolean }) {
  const name = lang === "hi" ? p.titleHi : p.title;
  const off = p.mrp > p.price ? Math.round((1 - p.price / p.mrp) * 100) : 0;
  // Studio shots on white (electronics) are shown whole on the paper ground; photographs of crafts fill the frame.
  const art = cn("aspect-[4/5] transition duration-700 ease-[cubic-bezier(.22,1,.36,1)] group-hover:scale-[1.035]", p.category === "electronics" && "object-contain p-6");
  return (
    <article className="group relative flex flex-col gap-3">
      <div className="relative">
        <Link href={`/product/${p.id}`} className="relative block overflow-hidden rounded-lg bg-surface2 ring-1 ring-inset ring-line/60">
          {defer && !eager ? <DeferredArt src={artUrl(p)} alt={p.title} className={art} /> : <ProductArt eager={eager} src={artUrl(p)} alt={p.title} className={art} />}
          <span className="absolute left-2.5 top-2.5 flex flex-col items-start gap-1.5">
            {off >= 5 && p.stock > 0 && <span className="rounded-sm bg-pop px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-pop-fg">−{off}%</span>}
            {p.stock > 0 && p.stock <= 5 && <span className="rounded-sm bg-surface/95 px-1.5 py-0.5 text-[11px] font-medium text-warn backdrop-blur">{t("low_stock", lang, { n: p.stock })}</span>}
            {p.stock < 1 && <span className="rounded-sm bg-surface/95 px-1.5 py-0.5 text-[11px] font-medium text-bad backdrop-blur">{t("shop.soldOut", lang)}</span>}
          </span>
        </Link>
        <HeartButton id={p.id} title={name} className="absolute right-2.5 top-2.5" />
        {!p.hasVariants && <QuickViewButton id={p.id} image={artUrl(p)} title={name} rating={p.rating} />}
      </div>
      <div className="space-y-1">
        {seller && <div className="truncate text-[11px] font-medium uppercase tracking-[0.08em] text-muted"><span className="sr-only">{t("shop.soldBy", lang, { name: seller.name })}</span><span aria-hidden>{seller.name}</span></div>}
        <Link href={`/product/${p.id}`} className="line-clamp-2 text-[15px] font-medium leading-snug tracking-tight hover:underline">{name}</Link>
        <div className="flex items-baseline gap-2 pt-0.5 tabular-nums">
          <span className="font-semibold">{p.hasVariants && <span className="mr-1 text-xs font-normal text-muted">from</span>}{formatINR(p.price)}</span>
          {off >= 5 && <span className="text-sm text-muted line-through">{formatINR(p.mrp)}</span>}
          {p.ratingCount ? <span className="ml-auto flex items-center gap-1 text-xs text-muted"><span aria-hidden className="text-sun">★</span><span className="sr-only">Rated </span>{p.rating.toFixed(1)}</span> : null}
        </div>
        {why?.[0] && <div className="truncate text-xs text-muted">{why[0]}</div>}
        <div className="pt-1.5"><AddToCart id={p.id} stock={p.stock} compact chooseHref={p.hasVariants && p.stock > 0 ? `/product/${p.id}` : undefined} /></div>
      </div>
    </article>
  );
}

/** Kept here for existing imports; the skeleton lives in skeletons.tsx (a client component, so its label follows the language). */
export { ProductGridSkeleton } from "./skeletons";
