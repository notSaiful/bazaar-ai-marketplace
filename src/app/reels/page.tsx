import type { Metadata } from "next";
import { feedAds, getProduct, getSeller } from "@/lib/store";
import { getSession } from "@/lib/session";
import { t } from "@/lib/i18n";
import { formatINR } from "@/lib/money";
import { artUrl } from "@/lib/utils";
import { ReelsFeed } from "@/components/reels-feed";
import { toItem, type FeedItem } from "@/modules/reels/dto";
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

/**
 * Reels: seller videos with their products. Real accounts read published reels from PostgreSQL (as the viewer, so RLS decides what is visible);
 * the labelled demo shows the sample reels. A shared link (?r=<id>) opens that reel first if it is still public.
 */
export default async function ReelsPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  const s = await getSession();
  const hi = s.lang === "hi";
  if (authMode() === "supabase") {
    const { r } = await searchParams;
    const a = await getAuth(); const pool = getPool();
    const [first, page] = pool ? await Promise.all([r ? feed(pool, a.claims, { only: r, limit: 1 }) : Promise.resolve([]), feed(pool, a.claims, { limit: PAGE })]) : [[], []];
    const list = [...first, ...page.filter((x) => !first.some((f) => f.id === x.id))];
    if (!list.length) return <EmptyState emoji="🎬" title={t("reels.empty.title", s.lang)} hint={t("reels.empty.hint", s.lang)} />;
    return (<>
      <h1 className="sr-only">{t("samples.title", s.lang)}</h1>
      <ReelsFeed items={list.map(toItem)} more={page.length >= PAGE} startId={first[0]?.id} />
    </>);
  }
  const items: FeedItem[] = feedAds()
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
        products: [{ id: p.id, title: hi ? p.titleHi : p.title, price: formatINR(p.price), image: artUrl(p), stock: p.stock }],
        shop: { id: shop.id, name: shop.name, emoji: shop.emoji, hue: shop.hue },
      };
    });
  if (!items.length) return <EmptyState emoji="🎬" title={t("samples.empty.title", s.lang)} hint={t("samples.empty.hint", s.lang)} />;
  return (
    <>
      <h1 className="sr-only">{t("samples.title", s.lang)}</h1>
      <ReelsFeed items={items} />
    </>
  );
}
