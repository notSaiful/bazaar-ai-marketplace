import Link from "next/link";
import type { CSSProperties } from "react";
import { ArrowRight, ArrowUpRight, Globe2, MessageSquareQuote, Truck, WalletCards } from "lucide-react";
import { CATEGORIES } from "@/lib/catalog";
import { getCatalogue } from "@/modules/catalogue";
import { getSession } from "@/lib/session";
import { t } from "@/lib/i18n";
import { authMode } from "@/lib/auth/config";
import { formatINR } from "@/lib/money";
import { artUrl, cn } from "@/lib/utils";
import { SearchBox } from "@/components/search-box";
import { ProductCard } from "@/components/product-card";
import { RecentlyViewed } from "@/components/recently-viewed";
import { DeferredArt } from "@/components/deferred-art";
import { ProductArt } from "@/components/ui";
import type { Product } from "@/lib/types";

const d = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;
/** Hand-picked for the demo catalogue: the strongest photographs, in the order that tells the story. Real catalogues fall back to the best-rated products that have a photo. */
const EDITORIAL = ["p_09", "p_18", "p_04", "p_29", "p_06", "p_15", "p_30", "p_23", "p_20", "p_21", "p_12", "p_19"];
const CRAFT_IMG: Record<string, string> = { apparel: "p_04", home: "p_09", jewellery: "p_18", food: "p_29", electronics: "p_37" };

function Eyebrow({ children, tone = "pop" }: { children: React.ReactNode; tone?: "pop" | "muted" }) {
  return <p className={cn("text-[11px] font-semibold uppercase tracking-[0.2em]", tone === "pop" ? "text-pop" : "text-muted")}>{children}</p>;
}
function SectionHead({ id, eyebrow, title, href, cta }: { id: string; eyebrow?: string; title: string; href?: string; cta?: string }) {
  return (
    <div data-reveal className="mb-6 flex flex-wrap items-end justify-between gap-3 border-b border-line pb-4">
      <div className="space-y-1.5">{eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}<h2 id={id} className="font-display text-3xl font-medium tracking-tight sm:text-4xl">{title}</h2></div>
      {href && <Link href={href} className="group inline-flex items-center gap-1.5 text-sm font-medium transition hover:text-pop">{cta}<ArrowRight className="size-4 transition group-hover:translate-x-0.5" aria-hidden /></Link>}
    </div>
  );
}

export default async function Home() {
  const s = await getSession(); const L = s.lang; const hi = L === "hi";
  const cat = await getCatalogue(); const live = await cat.liveProducts(); const sellers = await cat.sellers();
  const catName = Object.fromEntries(CATEGORIES.map((c) => [c.slug, hi ? c.nameHi : c.name]));
  const shopOf = (id: string) => sellers.find((x) => x.id === id);
  const byId = new Map(live.map((p) => [p.id, p]));
  const strength = (p: Product) => p.rating * Math.log(2 + (p.ratingCount ?? 0));
  const photographed = live.filter((p) => p.image && p.category !== "electronics").sort((a, b) => strength(b) - strength(a));
  const editorial = [...EDITORIAL.map((id) => byId.get(id)), ...photographed].filter((p): p is Product => !!p).filter((p, i, a) => a.findIndex((x) => x.id === p.id) === i);
  const forCategory = (slug: string) => byId.get(CRAFT_IMG[slug]) ?? live.filter((p) => p.category === slug && p.image).sort((a, b) => strength(b) - strength(a))[0] ?? live.find((p) => p.category === slug);
  const hero = editorial.slice(0, 3);
  const inStock = (p: Product) => p.stock > 0;
  const collections = [
    { n: 1, href: "/search?q=diya", img: byId.get("p_09") ?? editorial[0], span: "lg:col-span-7 lg:row-span-2" },
    { n: 2, href: "/search?category=apparel", img: byId.get("p_06") ?? editorial[1], span: "lg:col-span-5" },
    { n: 3, href: "/search?category=jewellery", img: byId.get("p_18") ?? editorial[2], span: "lg:col-span-5" },
    { n: 4, href: "/search?category=food", img: byId.get("p_29") ?? editorial[3], span: "lg:col-span-12 lg:row-auto" },
  ];
  // The best photographs lead; anything unphotographed or studio-on-white follows by rating. Each product appears once on the page.
  const rest = [...live].filter(inStock).sort((a, b) => strength(b) - strength(a));
  const bestsellers = [...editorial.slice(3).filter(inStock), ...rest].filter((p, i, a) => a.findIndex((x) => x.id === p.id) === i).slice(0, 8);
  const used = new Set([...hero, ...bestsellers].map((p) => p.id));
  const newest = [...live].filter((p) => !used.has(p.id)).sort((a, b) => (Number(!!b.image && b.category !== "electronics") - Number(!!a.image && a.category !== "electronics")) || b.createdAt.localeCompare(a.createdAt)).slice(0, 10);
  const makers = sellers.filter((x) => x.status === "active").map((m) => ({ m, items: live.filter((p) => p.sellerId === m.id) })).filter((x) => x.items.length);
  const trust = [[WalletCards, 1], [Truck, 2], [Globe2, 3], [MessageSquareQuote, 4]] as const;

  return (
    <div className="space-y-16 sm:space-y-24">
      {/* Hero: one idea, one search, an art-directed collage of the strongest photographs */}
      <section className="grid items-center gap-10 pt-2 lg:grid-cols-[1.02fr_1fr] lg:gap-16">
        <div>
          <div className="rise"><Eyebrow>{t("home.eyebrow", L)}</Eyebrow></div>
          <h1 className="rise mt-4 text-[46px] leading-[0.98] sm:text-[72px] lg:text-[84px]" style={d(60)}>{t("hero_title", L)}</h1>
          <p className="rise mt-6 max-w-lg text-lg leading-relaxed text-muted" style={d(120)}>{t("hero_sub", L)}</p>
          <div className="rise relative z-20 mt-8 max-w-xl" style={d(180)}><SearchBox big placeholder={t("search_ph", L)} /></div>
          <p className="rise mt-3 text-xs text-muted" style={d(220)}>{t("shop.home.tryHint", L)}</p>
          <dl className="rise mt-10 flex gap-10 border-t border-line pt-5" style={d(260)}>
            {[[t("home.stat.products", L), String(live.length)], [t("home.stat.makers", L), String(makers.length)], [t("home.stat.delivery", L), t("home.stat.free", L)]].map(([k, v]) => (
              <div key={k}><dt className="text-[11px] uppercase tracking-[0.14em] text-muted">{k}</dt><dd className="mt-1 font-display text-3xl tabular-nums">{v}</dd></div>))}
          </dl>
        </div>
        {hero.length >= 3 && (
          <div className="relative grid aspect-square grid-cols-6 grid-rows-6 gap-3 sm:aspect-[5/6]">
            {hero.map((p, i) => {
              const place = ["col-span-4 row-span-6", "col-span-2 col-start-5 row-span-3", "col-span-2 col-start-5 row-span-3 row-start-4"][i];
              return (
                <Link key={p.id} href={`/product/${p.id}`} className={cn("group relative overflow-hidden rounded-lg bg-surface2 ring-1 ring-inset ring-line/60", place)}>
                  <ProductArt src={artUrl(p)} alt={hi ? p.titleHi : p.title} eager={i === 0} sizes={i === 0 ? "(min-width: 1024px) 34vw, 70vw" : "(min-width: 1024px) 18vw, 35vw"} className="!aspect-auto h-full transition duration-[900ms] ease-[cubic-bezier(.22,1,.36,1)] group-hover:scale-[1.04]" />
                  <span className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-2 rounded-md bg-surface/92 px-2.5 py-1.5 text-xs backdrop-blur">
                    <span className="min-w-0 truncate font-medium">{hi ? p.titleHi : p.title}</span><span className="shrink-0 tabular-nums text-muted">{formatINR(p.price)}</span>
                  </span>
                </Link>);
            })}
          </div>
        )}
      </section>

      {/* Shop by craft: image-led tiles */}
      <section aria-labelledby="craft">
        <SectionHead id="craft" title={t("home.craft.title", L)} href="/search" cta={t("action.viewAll", L)} />
        <ul className="no-scrollbar relative -mx-4 flex snap-x gap-3 overflow-x-auto px-4 sm:mx-0 sm:grid sm:grid-cols-5 sm:overflow-visible sm:px-0">
          {CATEGORIES.map((c, i) => { const p = forCategory(c.slug); return (
            <li key={c.slug} className="w-[44%] shrink-0 snap-start sm:w-auto" data-reveal style={d(i * 70)}>
              <Link href={`/search?category=${c.slug}`} className="group relative block aspect-[3/4] overflow-hidden rounded-lg bg-surface2 ring-1 ring-inset ring-line/60">
                {p && <DeferredArt src={artUrl(p)} alt="" sizes="(min-width: 640px) 20vw, 44vw" className="!aspect-auto h-full transition duration-700 group-hover:scale-[1.05]" />}
                <span className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/5 to-transparent" aria-hidden />
                <span className="absolute inset-x-3 bottom-3 flex items-end justify-between text-white"><span className="font-display text-xl leading-tight">{catName[c.slug]}</span><ArrowUpRight className="size-5 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden /></span>
              </Link>
            </li>); })}
        </ul>
      </section>

      {/* Collections: an editorial grid with one dominant story */}
      <section id="collections" aria-labelledby="col" className="scroll-mt-24">
        <SectionHead id="col" eyebrow={t("home.col.eyebrow", L)} title={t("home.col.title", L)} />
        <div className="grid gap-3 lg:grid-cols-12">
          {collections.map(({ n, href, img, span }) => img && (
            <Link key={n} href={href} data-reveal className={cn("group relative isolate flex min-h-64 flex-col justify-end overflow-hidden rounded-lg bg-surface2 p-6 text-white sm:min-h-80 lg:min-h-72", span, n === 1 && "lg:min-h-[36rem]", n === 4 && "lg:min-h-64")}>
              <DeferredArt src={artUrl(img)} alt="" sizes={n === 1 ? "(min-width: 1024px) 58vw, 100vw" : "(min-width: 1024px) 42vw, 100vw"} className="!absolute !inset-0 -z-10 !aspect-auto h-full w-full transition duration-[1200ms] group-hover:scale-[1.03]" />
              <span className="absolute inset-0 -z-10 bg-gradient-to-t from-black/85 via-black/45 to-black/5" aria-hidden />
              <span className="font-display text-3xl leading-[1.05] sm:text-4xl">{t(`home.col${n}.title`, L)}</span>
              <span className="mt-2 max-w-sm text-sm text-white/90">{t(`home.col${n}.body`, L)}</span>
              <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium">{t("home.col.explore", L)}<ArrowRight className="size-4 transition group-hover:translate-x-1" aria-hidden /></span>
            </Link>))}
        </div>
      </section>

      {/* Bestsellers */}
      <section aria-labelledby="best">
        <SectionHead id="best" eyebrow={t("home.best.eyebrow", L)} title={t("home.best.title", L)} href="/search" cta={t("action.viewAll", L)} />
        <div className="grid grid-cols-2 gap-x-4 gap-y-10 md:grid-cols-3 lg:grid-cols-4">
          {bestsellers.map((p, i) => <div key={p.id} {...(i >= 4 ? { "data-reveal": "", style: d((i % 4) * 80) } : {})}><ProductCard p={p} seller={shopOf(p.sellerId)} lang={L} eager={i < 2} defer={i >= 4} /></div>)}
        </div>
      </section>

      <RecentlyViewed />

      {/* New arrivals: a horizontal strip */}
      <section aria-labelledby="new">
        <SectionHead id="new" title={t("shop.home.new", L)} href="/search" cta={t("action.seeAll", L)} />
        <ul className="no-scrollbar relative -mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
          {newest.map((p) => <li key={p.id} className="w-[58%] shrink-0 snap-start sm:w-[24%]"><ProductCard p={p} seller={shopOf(p.sellerId)} lang={L} defer /></li>)}
        </ul>
      </section>

      {/* Makers */}
      <section id="makers" aria-labelledby="mk" className="scroll-mt-24">
        <SectionHead id="mk" eyebrow={t("home.makers.eyebrow", L)} title={t("sellers", L)} />
        <p className="-mt-2 mb-6 max-w-2xl text-muted">{t("home.makers.sub", L)}</p>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {makers.map(({ m, items }, i) => {
            const shots = items.filter((p) => p.image).slice(0, 3); const thumbs = shots.length ? shots : items.slice(0, 3);
            return (
              <Link key={m.id} href={`/store/${m.id}`} data-reveal style={d((i % 3) * 90)} className="group block">
                <div className="grid aspect-[4/3] grid-cols-3 grid-rows-2 gap-1 overflow-hidden rounded-lg bg-line ring-1 ring-inset ring-line/60">
                  {thumbs.map((p, k) => <div key={p.id} className={cn("overflow-hidden bg-surface2", k === 0 ? "col-span-2 row-span-2" : "")}><DeferredArt src={artUrl(p)} alt="" sizes="(min-width: 1024px) 22vw, (min-width: 640px) 45vw, 90vw" className="!aspect-auto h-full transition duration-700 group-hover:scale-[1.04]" /></div>)}
                </div>
                <div className="mt-4 flex items-start justify-between gap-3">
                  <div className="min-w-0"><h3 className="font-display text-2xl leading-tight tracking-tight">{m.name}</h3><p className="mt-1 text-sm text-muted">{m.tagline}</p></div>
                  <span className="mt-1 shrink-0 text-right text-xs text-muted"><span className="block">{m.city}</span><span className="block tabular-nums"><span className="text-sun" aria-hidden>★</span> {m.rating.toFixed(1)} · {t("shop.nProducts", L, { n: items.length })}</span></span>
                </div>
              </Link>);
          })}
          <Link href={authMode() === "supabase" ? "/register?as=seller" : "/seller/onboarding"} data-reveal className="group flex flex-col justify-between rounded-lg border border-dashed border-fg/30 p-6 transition hover:border-pop hover:bg-surface sm:aspect-[4/3] lg:aspect-auto lg:min-h-[19rem]">
            <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-pop">{t("home.sell.cta", L)}</span>
            <span><span className="font-display block text-3xl leading-tight">{t("home.sell.title", L)}</span><span className="mt-2 block max-w-xs text-sm text-muted">{t("home.sell.body", L)}</span></span>
            <span className="inline-flex items-center gap-1.5 text-sm font-medium">{t("home.sell.cta", L)}<ArrowRight className="size-4 transition group-hover:translate-x-1" aria-hidden /></span>
          </Link>
        </div>
      </section>

      {/* Trust */}
      <section aria-label="Why Bazaar" className="grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
        {trust.map(([Icon, n]) => (
          <div key={n} className="flex gap-4 bg-surface p-6"><Icon className="mt-0.5 size-5 shrink-0 text-pop" aria-hidden /><div><h3 className="text-sm font-semibold">{t(`home.trust.${n}.t`, L)}</h3><p className="mt-1 text-sm text-muted">{t(`home.trust.${n}.b`, L)}</p></div></div>))}
      </section>

      {/* Story + closing call */}
      <section data-reveal className="relative overflow-hidden rounded-lg bg-accent px-6 py-14 text-accent-fg sm:px-14 sm:py-20">
        <p className="font-display max-w-3xl text-3xl leading-[1.12] sm:text-5xl">{t("home.story", L)}</p>
        <div className="mt-10 flex flex-wrap items-center gap-5">
          <Link href="/search" className="inline-flex h-12 items-center gap-2 rounded-lg bg-accent-fg px-6 text-sm font-medium text-accent transition hover:opacity-90">{t("shop.home.startShopping", L)} <ArrowRight className="size-4" aria-hidden /></Link>
          <span className="text-sm opacity-60">{t("shop.home.ctaBody", L)}</span>
        </div>
      </section>
    </div>
  );
}
