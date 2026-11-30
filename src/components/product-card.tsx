import Link from "next/link";
import { QuickViewButton } from "./quick-view";
import type { Product } from "@/lib/types";
import { getSeller } from "@/lib/store";
import { formatINR } from "@/lib/money";
import { t } from "@/lib/i18n";
import { artUrl } from "@/lib/utils";
import { AddToCart } from "./cart";
import { ProductArt } from "./ui";
import { HeartButton } from "./wishlist";
import { DeferredArt } from "./deferred-art";

/** `defer` mounts the photo only near the viewport (use for cards past the first row). */
export function ProductCard({ p, lang = "en", why, eager, defer }: { p: Product; lang?: "en" | "hi"; why?: string[]; eager?: boolean; defer?: boolean }) {
  const seller = getSeller(p.sellerId);
  const name = lang === "hi" ? p.titleHi : p.title;
  return (
    <article className="group flex flex-col gap-3.5">
      <div className="relative">
        <Link href={`/product/${p.id}`} className="relative block overflow-hidden rounded-2xl bg-surface2 transition duration-500 group-hover:lift">
          {defer && !eager ? (
            <DeferredArt src={artUrl(p)} alt={p.title} className="transition duration-700 ease-[cubic-bezier(.22,1,.36,1)] group-hover:scale-[1.04]" />
          ) : (
            <ProductArt eager={eager} src={artUrl(p)} alt={p.title} className="transition duration-700 ease-[cubic-bezier(.22,1,.36,1)] group-hover:scale-[1.04]" />
          )}
          {p.stock > 0 && p.stock <= 5 && <span className="absolute left-2.5 top-2.5 rounded-full bg-surface/95 px-2.5 py-1 text-[11px] font-semibold text-warn shadow-sm sm:left-3 sm:top-3">{t("low_stock", lang, { n: p.stock })}</span>}
          {p.stock < 1 && <span className="absolute left-2.5 top-2.5 rounded-full bg-surface/95 px-2.5 py-1 text-[11px] font-semibold text-bad shadow-sm sm:left-3 sm:top-3">{t("shop.soldOut", lang)}</span>}
          {seller && (
            <span title={t("shop.soldBy", lang, { name: seller.name })} className="absolute bottom-2.5 right-2.5 grid size-8 place-items-center rounded-full border-2 border-surface text-sm shadow-sm sm:bottom-3 sm:right-3 sm:size-9 sm:text-base" style={{ background: `hsl(${seller.hue} 70% 90%)` }}>
              <span aria-hidden>{seller.emoji}</span><span className="sr-only">{t("shop.soldBy", lang, { name: seller.name })}</span>
            </span>
          )}
        </Link>
        <HeartButton id={p.id} title={name} className="absolute right-2.5 top-2.5 sm:right-3 sm:top-3" />
        <QuickViewButton id={p.id} image={artUrl(p)} title={name} rating={p.rating} />
      </div>
      <div className="flex flex-1 flex-col gap-1 px-0.5">
        <div className="truncate text-[12.5px] text-muted">{seller?.name} · ★ {p.rating.toFixed(1)}{why?.[0] ? ` · ${why[0]}` : ""}</div>
        {/* Up to two lines; the price row sits at the bottom so rows stay aligned whatever the name length. */}
        <Link href={`/product/${p.id}`} className="line-clamp-2 text-[15px] font-medium leading-[1.3] tracking-tight hover:underline">{name}</Link>
        <div className="mt-auto flex items-center justify-between gap-2 pt-2">
          <span className="text-[17px] font-semibold tracking-tight tabular-nums">{formatINR(p.price)}</span>
          <AddToCart id={p.id} stock={p.stock} compact />
        </div>
      </div>
    </article>
  );
}

/** Kept here for existing imports; the skeleton lives in skeletons.tsx (a client component, so its label follows the language). */
export { ProductGridSkeleton } from "./skeletons";
