import type { Metadata } from "next";
import { feedAds, getProduct, getSeller } from "@/lib/store";
import { getSession } from "@/lib/session";
import { t } from "@/lib/i18n";
import { formatINR } from "@/lib/money";
import { artUrl } from "@/lib/utils";
import { ReelsFeed, type FeedCategory } from "@/components/reels-feed";
import { toItem, type FeedItem } from "@/modules/reels/dto";
import { CATEGORIES } from "@/lib/catalog";
import { EmptyState } from "@/components/ui";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { feed } from "@/modules/reels/pg";

export async function generateMetadata(): Promise<Metadata> {
  const s = await getSession();
  return { title: t("samples.title", s.lang), description: t("samples.feed", s.lang) };
}

const PAGE = 8;
type SP = Promise<{ r?: string | string[]; shop?: string | string[]; ad?: string | string[] }>;
const one = (v?: string | string[]) => (Array.isArray(v) ? v[0] : v);

/**
 * Reels: seller videos with their products. Real accounts read published reels from PostgreSQL (as the viewer, so RLS decides what is visible);
 * the labelled demo shows the sample reels. `?r=` opens a shared reel first; `?shop=` shows one shop's reels (from its shop page); `?ad=` (demo) opens at that ad.
 */
export default async function ReelsPage({ searchParams }: { searchParams: SP }) {
  const s = await getSession();
  const hi = s.lang === "hi";
  const q = await searchParams;
  const categoriesFor = (items: FeedItem[]): FeedCategory[] => CATEGORIES.filter((c) => items.some((it) => it.product.category === c.slug)).map((c) => ({ slug: c.slug, name: hi ? c.nameHi : c.name }));
  if (authMode() === "supabase") {
    const a = await getAuth(); const pool = getPool();
    const shopId = one(q.shop);
    const [first, page] = pool ? await Promise.all([one(q.r) ? feed(pool, a.claims, { only: one(q.r), limit: 1 }) : Promise.resolve([]), feed(pool, a.claims, { limit: PAGE, vendor: shopId })]) : [[], []];
    const list = [...first, ...page.filter((x) => !first.some((f) => f.id === x.id))].map(toItem);
    if (!list.length) return <EmptyState emoji="🎬" title={t("reels.empty.title", s.lang)} hint={t("reels.empty.hint", s.lang)} />;
    const shop = shopId && list[0] ? { id: shopId, name: list[0].shop.name } : undefined;
    return (<>
      <h1 className="sr-only">{t("samples.title", s.lang)}</h1>
      <ReelsFeed key={`${shopId ?? "all"}:${one(q.r) ?? ""}`} items={list} categories={categoriesFor(list)} shop={shop} shopId={shopId} more={page.length >= PAGE} startIndex={0} />
    </>);
  }
  const shopSeller = one(q.shop) ? getSeller(one(q.shop)!) : undefined;
  const shop = shopSeller && shopSeller.status === "active" ? { id: shopSeller.id, name: shopSeller.name } : undefined;
  const items: FeedItem[] = feedAds()
    .filter((a) => !shop || a.sellerId === shop.id)
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((a) => {
      const p = getProduct(a.productId)!;
      const sh = getSeller(a.sellerId)!;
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
        shop: { id: sh.id, name: sh.name, emoji: sh.emoji, hue: sh.hue, city: sh.city },
      };
    });
  if (!items.length) return <EmptyState emoji="🎬" title={t("samples.empty.title", s.lang)} hint={t("samples.empty.hint", s.lang)} />;
  const startIndex = Math.max(0, items.findIndex((it) => it.id === one(q.ad)));
  return (
    <>
      <h1 className="sr-only">{t("samples.title", s.lang)}</h1>
      <ReelsFeed key={shop?.id ?? "all"} items={items} categories={categoriesFor(items)} shop={shop} startIndex={startIndex} />
    </>
  );
}
