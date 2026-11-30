import Link from "next/link";
import { notFound } from "next/navigation";
import { getCatalogue } from "@/modules/catalogue";
import { Clapperboard } from "lucide-react";
import { feedAds, getProduct } from "@/lib/store";
import { artUrl } from "@/lib/utils";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { feed } from "@/modules/reels/pg";
import { getSession } from "@/lib/session";
import { t } from "@/lib/i18n";
import { ProductCard } from "@/components/product-card";
import { EmptyState } from "@/components/ui";

export default async function StorePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const cat = await getCatalogue();
  const seller = await cat.getSeller(id);
  const s = await getSession();
  if (!seller || (seller.status !== "active" && s.role === "customer")) notFound();
  const prods = (await cat.liveProducts()).filter((p) => p.sellerId === id);
  const hi = s.lang === "hi";
  // This shop's reels, newest first: real accounts read published reels from PostgreSQL; the demo shows its sample ads. Each opens the feed at that reel.
  type Tile = { key: string; href: string; poster: string; title: string };
  let tiles: Tile[] = [];
  let about: string | null = null;
  if (authMode() === "supabase") {
    const pool = getPool(); const a = await getAuth();
    if (pool && /^[0-9a-f-]{36}$/i.test(id)) about = ((await pool.query("select description from vendors where id = $1::uuid and status = 'active'", [id]).catch(() => ({ rows: [] }))).rows[0] as { description: string | null } | undefined)?.description ?? null;
    tiles = pool ? (await feed(pool, a.claims, { vendor: id, limit: 12 }).catch(() => [])).map((r) => ({ key: r.id, href: `/reels?r=${r.id}`, poster: r.poster, title: r.title })) : [];
  } else {
    tiles = feedAds().filter((a) => a.sellerId === id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .flatMap((a) => { const p = getProduct(a.productId); return p ? [{ key: a.id, href: `/reels?shop=${id}&ad=${a.id}`, poster: a.poster ?? artUrl(p), title: hi ? p.titleHi : p.title }] : []; });
  }
  return (
    <div className="space-y-8">
      <header><h1 className="text-4xl sm:text-5xl">{seller.name}</h1><p className="mt-1 text-muted">{seller.tagline} · {seller.city}</p>{about && <p className="mt-3 max-w-2xl whitespace-pre-line text-sm">{about}</p>}{authMode() === "supabase" && /^[0-9a-f-]{36}$/i.test(id) && <Link href={`/account/messages/new?shop=${id}`} className="mt-3 inline-flex min-h-10 items-center rounded-full border-2 border-ink px-4 text-sm font-semibold transition hover:bg-sun hover:text-sun-fg">Message the shop</Link>}</header>
      {tiles.length > 0 && (
        <section aria-labelledby="shop-ads" className="space-y-3">
          <h2 id="shop-ads" className="flex items-center gap-2 font-display text-2xl"><Clapperboard className="size-5" aria-hidden />{t("samples.shopAds", s.lang, { shop: seller.name })}</h2>
          <ul className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
            {tiles.map((x) => (
              <li key={x.key} className="w-28 shrink-0 sm:w-32">
                <Link prefetch={false} href={x.href} aria-label={t("samples.watch", s.lang, { title: x.title })} className="group relative block aspect-[9/16] overflow-hidden rounded-xl border-2 border-ink bg-black">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={x.poster} alt="" width={432} height={768} loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-500 group-hover:scale-105" />
                  <span aria-hidden className="absolute inset-x-0 bottom-0 line-clamp-2 bg-gradient-to-t from-black/85 to-transparent p-2 pt-6 text-xs font-medium leading-snug text-white">{x.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {prods.length ? <div className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4">{prods.map((p, i) => <ProductCard key={p.id} p={p} seller={seller} lang={s.lang} eager={i < 2} defer={i >= 4} />)}</div> : <EmptyState title={t("shop.noProducts", s.lang)} />}
    </div>
  );
}
