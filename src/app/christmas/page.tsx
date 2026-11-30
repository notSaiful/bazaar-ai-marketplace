import type { Metadata } from "next";
import Link from "next/link";
import { getSeller, liveProducts } from "@/lib/store";
import { getSession } from "@/lib/session";
import { t } from "@/lib/i18n";
import { XMAS_GROUPS } from "@/lib/suggest";
import { cn, productGrid } from "@/lib/utils";
import { ProductCard } from "@/components/product-card";
import { PageHeader } from "@/components/ui";

type SP = Promise<{ g?: string | string[] }>;

export async function generateMetadata(): Promise<Metadata> {
  const { lang } = await getSession();
  return { title: t("browse.xmas.title", lang), description: t("browse.xmas.heroSub", lang) };
}

/** The Christmas & New Year collection: everything in the "festive" category, with sub-group chips. */
export default async function ChristmasPage({ searchParams }: { searchParams: SP }) {
  const s = await getSession();
  const raw = (await searchParams).g;
  const want = Array.isArray(raw) ? raw[0] : raw;
  const group = XMAS_GROUPS.find((g) => g.slug === want);
  const all = liveProducts().filter((p) => p.category === "festive");
  const items = (group ? all.filter((p) => p.tags.includes(group.tag)) : all).sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0) || b.rating - a.rating);
  const shops = [...new Set(all.map((p) => p.sellerId))].map((id) => getSeller(id)).filter((x) => !!x);
  const chip = (on: boolean) => cn("flex h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium transition", on ? "border-accent bg-accent text-accent-fg" : "border-line bg-surface hover:bg-surface2");
  return (
    <div className="space-y-8">
      <PageHeader title={t("browse.xmas.title", s.lang)} sub={t("browse.xmas.sub", s.lang, { n: shops.length })} />
      <nav aria-label={t("browse.xmas.groups", s.lang)} className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        <Link prefetch={false} href="/christmas" aria-current={!group ? "page" : undefined} className={chip(!group)}><span aria-hidden>🎄</span>{t("browse.xmas.all", s.lang)}</Link>
        {XMAS_GROUPS.map((g) => (
          <Link prefetch={false} key={g.slug} href={`/christmas?g=${g.slug}`} aria-current={group?.slug === g.slug ? "page" : undefined} className={chip(group?.slug === g.slug)}>
            <span aria-hidden>{g.emoji}</span>{t(`browse.xmas.${g.slug}`, s.lang)}
          </Link>
        ))}
      </nav>
      <section aria-labelledby="xmas-results" className="space-y-5">
        <h2 id="xmas-results" className="text-sm text-muted">{t("browse.xmas.count", s.lang, { n: items.length })}</h2>
        <div className={productGrid}>{items.map((p, i) => <ProductCard key={p.id} p={p} lang={s.lang} eager={i < 2} defer={i >= 4} />)}</div>
      </section>
      <section aria-labelledby="xmas-shops" className="space-y-4">
        <h2 id="xmas-shops" className="text-xl font-semibold tracking-tight sm:text-2xl">{t("browse.xmas.shops", s.lang)}</h2>
        <ul className="grid gap-3 sm:grid-cols-3">
          {shops.map((x) => (
            <li key={x.id}>
              <Link prefetch={false} href={`/store/${x.id}`} className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-4 transition hover:bg-surface2">
                <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-xl text-2xl" style={{ background: `hsl(${x.hue} 70% 92%)` }}>{x.emoji}</span>
                <span className="min-w-0"><span className="block truncate font-semibold">{x.name}</span><span className="block truncate text-sm text-muted">{x.city}</span></span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
