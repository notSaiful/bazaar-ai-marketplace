import type { Metadata } from "next";
import { feedAds, getProduct, getSeller } from "@/lib/store";
import { getSession } from "@/lib/session";
import { t } from "@/lib/i18n";
import { formatINR } from "@/lib/money";
import { artUrl } from "@/lib/utils";
import { ReelsFeed, type FeedCategory, type FeedItem } from "@/components/reels-feed";
import { CATEGORIES } from "@/lib/catalog";
import { EmptyState } from "@/components/ui";

export async function generateMetadata(): Promise<Metadata> {
  const s = await getSession();
  return { title: t("samples.title", s.lang), description: t("samples.feed", s.lang) };
}

type SP = Promise<{ shop?: string | string[]; ad?: string | string[] }>;
const one = (v?: string | string[]) => (Array.isArray(v) ? v[0] : v);

export default async function SamplesPage({ searchParams }: { searchParams: SP }) {
  const s = await getSession();
  const hi = s.lang === "hi";
  // ?shop= shows one shop's ads (from its shop page); ?ad= opens at that ad. Unknown values are ignored.
  const q = await searchParams;
  const shopSeller = one(q.shop) ? getSeller(one(q.shop)!) : undefined;
  const shop = shopSeller && shopSeller.status === "active" ? { id: shopSeller.id, name: shopSeller.name } : undefined;
  const items: FeedItem[] = feedAds()
    .filter((a) => !shop || a.sellerId === shop.id)
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((a) => {
      const p = getProduct(a.productId)!;
      const shop = getSeller(a.sellerId)!;
      return {
        id: a.id,
        video: a.video,
        poster: a.poster ?? artUrl(p),
        caption: hi && a.captionHi ? a.captionHi : a.caption,
        durationSec: a.durationSec,
        product: {
          id: p.id, title: hi ? p.titleHi : p.title, price: formatINR(p.price), image: artUrl(p), stock: p.stock, lowStock: p.lowStockThreshold,
          category: p.category, description: hi ? p.descriptionHi : p.description, rating: p.rating, ratingCount: p.ratingCount ?? p.reviews.length,
        },
        shop: { id: shop.id, name: shop.name, emoji: shop.emoji, hue: shop.hue, city: shop.city },
      };
    });
  // Chips only for categories that have ads right now, in the store's usual order.
  const categories: FeedCategory[] = CATEGORIES.filter((c) => items.some((it) => it.product.category === c.slug)).map((c) => ({ slug: c.slug, name: hi ? c.nameHi : c.name }));
  const startIndex = Math.max(0, items.findIndex((it) => it.id === one(q.ad)));
  if (!items.length) return <EmptyState emoji="🎬" title={t("samples.empty.title", s.lang)} hint={t("samples.empty.hint", s.lang)} />;
  return (
    <>
      <h1 className="sr-only">{t("samples.title", s.lang)}</h1>
      <ReelsFeed items={items} categories={categories} shop={shop} startIndex={startIndex} />
    </>
  );
}
