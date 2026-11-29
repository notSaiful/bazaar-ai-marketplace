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
import { ProductArt, btn } from "@/components/ui";
import type { Product } from "@/lib/types";
import { GIFT_OCCASIONS } from "@/lib/suggest";

const d = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;
/** Hand-picked for the demo catalogue: the strongest photographs, in the order that tells the story. Real catalogues fall back to the best-rated products that have a photo. */
const EDITORIAL = ["p_09", "p_18", "p_04", "p_29", "p_06", "p_15", "p_30", "p_23", "p_20", "p_21", "p_12", "p_19"];
const CRAFT_IMG: Record<string, string> = { apparel: "p_04", home: "p_09", jewellery: "p_18", food: "p_29", electronics: "p_37" };

function Eyebrow({ children, tone = "pop" }: { children: React.ReactNode; tone?: "pop" | "muted" | "sun" }) {
  return <p className={cn("inline-block rounded-full px-3 py-1 text-xs font-bold tracking-wide", tone === "pop" && "bg-pop text-pop-fg", tone === "muted" && "bg-surface2 text-muted", tone === "sun" && "bg-sun text-sun-fg")}>{children}</p>;
}
const FIELDS = ["field-peacock", "field-gulabi", "field-sun", "field-ink"] as const;
function SectionHead({ id, eyebrow, title, href, cta }: { id: string; eyebrow?: string; title: string; href?: string; cta?: string }) {
  return (
    <div data-reveal className="mb-6 flex flex-wrap items-end justify-between gap-3 border-b-2 border-ink pb-4">
      <div className="space-y-1.5">{eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}<h2 id={id} className="font-display text-3xl leading-tight sm:text-5xl">{title}</h2></div>
      {href && <Link href={href} className="group inline-flex items-center gap-1.5 rounded-full border-2 border-ink px-4 py-1.5 text-sm font-semibold transition hover:bg-sun hover:text-sun-fg">{cta}<ArrowRight className="size-4 transition group-hover:translate-x-0.5" aria-hidden /></Link>}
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
      {/* Hero: a colour-blocked stall front. Headline and search on peacock, the strongest photograph in a mango arch, three more stalls beneath. */}
      <section aria-label="Bazaar" className="overflow-hidden rounded-xl border-2 border-ink">
        <div className="grid lg:grid-cols-[1.25fr_1fr]">
          <div className="field-peacock flex flex-col justify-between gap-10 p-6 sm:p-10 lg:p-12">
            <div>
              <div className="rise"><Eyebrow tone="sun">{t("home.eyebrow", L)}</Eyebrow></div>
              <h1 className="rise mt-5 text-[46px] leading-[0.98] sm:text-[72px] lg:text-[84px]" style={d(60)}>{t("hero_title", L)}</h1>
              <p className="rise mt-6 max-w-lg text-lg leading-relaxed text-white" style={d(120)}>{t("hero_sub", L)}</p>
              <div className="rise relative z-20 mt-8 max-w-xl" style={d(180)}><SearchBox big placeholder={t("search_ph", L)} /></div>
              <p className="rise mt-3 text-xs text-white" style={d(220)}>{t("shop.home.tryHint", L)}</p>
            </div>
            <dl className="rise flex gap-8 border-t-2 border-white/25 pt-5 sm:gap-12" style={d(260)}>
              {[[t("home.stat.products", L), String(live.length)], [t("home.stat.makers", L), String(makers.length)], [t("home.stat.delivery", L), t("home.stat.free", L)]].map(([k, v]) => (
                <div key={k}><dt className="text-xs font-semibold tracking-wide text-white">{k}</dt><dd className="mt-1 font-display text-3xl tabular-nums text-sun sm:text-4xl">{v}</dd></div>))}
            </dl>
          </div>
          {hero[0] && (
            <Link href={`/product/${hero[0].id}`} className="field-sun group relative flex min-h-[26rem] items-end justify-center overflow-hidden pt-12">
              <span className="relative block aspect-[5/6] w-[min(78%,23rem)] arch bg-ink shadow-[14px_0_0_0_#d01f68]">
                <ProductArt src={artUrl(hero[0])} alt={hi ? hero[0].titleHi : hero[0].title} eager sizes="(min-width: 1024px) 28vw, 70vw" className="!aspect-auto h-full transition duration-[900ms] ease-[cubic-bezier(.22,1,.36,1)] group-hover:scale-[1.04]" />
              </span>
              <span className="tag absolute right-5 top-6 rotate-[5deg] px-3 py-2 text-center sm:right-10"><span className="block font-display text-3xl leading-none tabular-nums">{formatINR(hero[0].price)}</span><span className="block max-w-[10rem] truncate text-xs">{hi ? hero[0].titleHi : hero[0].title}</span></span>
            </Link>
          )}
        </div>
        {hero.length >= 3 && (
          <div className="grid border-t-2 border-ink sm:grid-cols-3">
            {[hero[1], hero[2], editorial[3]].filter(Boolean).map((p, i) => (
              <Link key={p.id} href={`/product/${p.id}`} className={cn("group flex items-end gap-5 overflow-hidden px-6 pt-6", FIELDS[(i + 1) % 4], i > 0 && "sm:border-l-2 sm:border-ink")}>
                <span className="block aspect-[2/3] w-28 shrink-0 arch bg-ink sm:w-32"><ProductArt src={artUrl(p)} alt="" sizes="128px" className="!aspect-auto h-full transition duration-700 group-hover:scale-[1.06]" /></span>
                <span className="min-w-0 pb-6"><span className="font-display block text-2xl leading-tight">{hi ? p.titleHi : p.title}</span><span className="mt-1 block truncate text-sm font-semibold">{shopOf(p.sellerId)?.name}</span><span className="tag mt-3 px-2.5 py-0.5 tabular-nums">{formatINR(p.price)}</span></span>
              </Link>))}
          </div>
        )}
      </section>

      {/* Shop by craft: image-led tiles */}
      <section aria-labelledby="craft">
        <SectionHead id="craft" title={t("home.craft.title", L)} href="/search" cta={t("action.viewAll", L)} />
        <ul className="no-scrollbar relative -mx-4 flex snap-x gap-3 overflow-x-auto px-4 sm:mx-0 sm:grid sm:grid-cols-5 sm:overflow-visible sm:px-0">
          {CATEGORIES.map((c, i) => { const p = forCategory(c.slug); return (
            <li key={c.slug} className="w-[44%] shrink-0 snap-start sm:w-auto" data-reveal style={d(i * 70)}>
              <Link href={`/search?category=${c.slug}`} className={cn("group relative flex aspect-[3/4] flex-col justify-end overflow-hidden rounded-xl border-2 border-ink px-4 pt-5", FIELDS[i % 4])}>
                {p && <span className="mx-auto block h-[72%] w-[78%] arch bg-ink"><DeferredArt src={artUrl(p)} alt="" sizes="(min-width: 640px) 16vw, 36vw" className="!aspect-auto h-full transition duration-700 group-hover:scale-[1.06]" /></span>}
                <span className="flex items-center justify-between gap-2 py-3"><span className="font-display text-xl leading-tight">{catName[c.slug]}</span><ArrowUpRight className="size-5 shrink-0 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden /></span>
              </Link>
            </li>); })}
        </ul>
      </section>

      {/* Collections: an editorial grid with one dominant story */}
      <section id="collections" aria-labelledby="col" className="scroll-mt-24">
        <SectionHead id="col" eyebrow={t("home.col.eyebrow", L)} title={t("home.col.title", L)} />
        <div className="grid gap-3 lg:grid-cols-12">
          {collections.map(({ n, href, img, span }) => img && (
            <Link key={n} href={href} data-reveal className={cn("group relative isolate flex min-h-64 flex-col justify-end overflow-hidden rounded-xl border-2 border-ink bg-surface2 p-6 text-white sm:min-h-80 lg:min-h-72", span, n === 1 && "lg:min-h-[36rem]", n === 4 && "lg:min-h-64")}>
              <DeferredArt src={artUrl(img)} alt="" sizes={n === 1 ? "(min-width: 1024px) 58vw, 100vw" : "(min-width: 1024px) 42vw, 100vw"} className="!absolute !inset-0 -z-10 !aspect-auto h-full w-full transition duration-[1200ms] group-hover:scale-[1.03]" />
              <span className="absolute inset-0 -z-10 bg-gradient-to-t from-black/85 via-black/45 to-black/5" aria-hidden />
              <span className="font-display text-3xl leading-[1.05] sm:text-5xl">{t(`home.col${n}.title`, L)}</span>
              <span className="mt-2 max-w-sm text-sm text-white/90">{t(`home.col${n}.body`, L)}</span>
              <span className="mt-4 inline-flex w-fit items-center gap-1.5 rounded-full bg-sun px-4 py-1.5 text-sm font-semibold text-sun-fg">{t("home.col.explore", L)}<ArrowRight className="size-4 transition group-hover:translate-x-1" aria-hidden /></span>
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

      {/* Gift finder shortcuts */}
      <section aria-labelledby="gifts">
        <SectionHead id="gifts" title={t("browse.gift.find", s.lang)} href="/gifts" cta={t("browse.gift.seeAll", s.lang)} />
        <nav aria-label={t("browse.gift.occasions", s.lang)} className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
          {GIFT_OCCASIONS.map((o) => (
            <Link prefetch={false} key={o.slug} href={`/gifts?for=${o.slug}`} className="flex h-11 shrink-0 items-center gap-2 rounded-full border-2 border-ink bg-surface px-4 text-sm font-semibold transition hover:bg-sun hover:text-sun-fg">
              <span aria-hidden>{o.emoji}</span>{t(`browse.gift.${o.slug}`, s.lang)}
            </Link>
          ))}
        </nav>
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
                <div className="grid aspect-[4/3] grid-cols-3 grid-rows-2 gap-0.5 overflow-hidden rounded-xl border-2 border-ink bg-ink">
                  {thumbs.map((p, k) => <div key={p.id} className={cn("overflow-hidden bg-surface2", k === 0 ? "col-span-2 row-span-2" : "")}><DeferredArt src={artUrl(p)} alt="" sizes="(min-width: 1024px) 22vw, (min-width: 640px) 45vw, 90vw" className="!aspect-auto h-full transition duration-700 group-hover:scale-[1.04]" /></div>)}
                </div>
                <div className="mt-4 flex items-start justify-between gap-3">
                  <div className="min-w-0"><h3 className="font-display text-2xl leading-tight">{m.name}</h3><p className="mt-1 text-sm text-muted">{m.tagline}</p></div>
                  <span className="mt-1 shrink-0 text-right text-xs text-muted"><span className="block">{m.city}</span><span className="block tabular-nums"><span className="text-sun" aria-hidden>★</span> {m.rating.toFixed(1)} · {t("shop.nProducts", L, { n: items.length })}</span></span>
                </div>
              </Link>);
          })}
          <Link href={authMode() === "supabase" ? "/register?as=seller" : "/seller/onboarding"} data-reveal className="field-gulabi group flex flex-col justify-between rounded-xl border-2 border-ink p-6 transition hover:brightness-110 sm:aspect-[4/3] lg:aspect-auto lg:min-h-[19rem]">
            <span className="w-fit rounded-full bg-sun px-3 py-1 text-xs font-bold text-sun-fg">{t("home.sell.cta", L)}</span>
            <span><span className="font-display block text-3xl leading-tight">{t("home.sell.title", L)}</span><span className="mt-2 block max-w-xs text-sm text-white">{t("home.sell.body", L)}</span></span>
            <span className="inline-flex items-center gap-1.5 text-sm font-medium">{t("home.sell.cta", L)}<ArrowRight className="size-4 transition group-hover:translate-x-1" aria-hidden /></span>
          </Link>
        </div>
      </section>

      {/* Trust */}
      <section aria-label="Why Bazaar" className="grid overflow-hidden rounded-xl border-2 border-ink sm:grid-cols-2 lg:grid-cols-4">
        {trust.map(([Icon, n]) => (
          <div key={n} className={cn("flex gap-4 p-6 sm:[&:nth-child(2n)]:border-l-2 lg:[&:not(:first-child)]:border-l-2 border-ink", FIELDS[(n + 1) % 4], n > 2 && "border-t-2 lg:border-t-0")}><Icon className="mt-0.5 size-6 shrink-0" aria-hidden /><div><h3 className="font-display text-xl leading-tight">{t(`home.trust.${n}.t`, L)}</h3><p className="mt-1 text-sm">{t(`home.trust.${n}.b`, L)}</p></div></div>))}
      </section>

      {/* Story + closing call */}
      <section data-reveal className="field-ink relative overflow-hidden rounded-xl border-2 border-ink px-6 py-14 sm:px-14 sm:py-20">
        <div className="awning absolute inset-x-0 top-0 h-3" aria-hidden />
        <p className="font-display max-w-3xl text-3xl leading-[1.12] sm:text-5xl">{t("home.story", L)}</p>
        <div className="mt-10 flex flex-wrap items-center gap-5">
          <Link href="/search" className={btn("secondary", "lg")}>{t("shop.home.startShopping", L)} <ArrowRight className="size-4" aria-hidden /></Link>
          <span className="text-sm text-white/75">{t("shop.home.ctaBody", L)}</span>
        </div>
      </section>
    </div>
  );
}
