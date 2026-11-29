import type { Metadata } from "next";
import Link from "next/link";
import { liveProducts } from "@/lib/store";
import { getSession } from "@/lib/session";
import { t } from "@/lib/i18n";
import { GIFT_OCCASIONS, giftIdeas } from "@/lib/suggest";
import { cn } from "@/lib/utils";
import { ProductCard } from "@/components/product-card";
import { EmptyState, PageHeader, btn } from "@/components/ui";

type SP = Promise<{ for?: string | string[] }>;

export async function generateMetadata(): Promise<Metadata> {
  const { lang } = await getSession();
  return { title: t("browse.gift.title", lang), description: t("browse.gift.sub", lang) };
}

export default async function GiftsPage({ searchParams }: { searchParams: SP }) {
  const s = await getSession();
  const raw = (await searchParams).for;
  const want = Array.isArray(raw) ? raw[0] : raw;
  const active = GIFT_OCCASIONS.some((o) => o.slug === want) ? want : undefined;
  const items = giftIdeas(liveProducts(), active);
  const chip = (on: boolean) => cn("flex h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium transition", on ? "border-accent bg-accent text-accent-fg" : "border-line bg-surface hover:bg-surface2");
  return (
    <div className="space-y-8">
      <PageHeader title={t("browse.gift.title", s.lang)} sub={t("browse.gift.sub", s.lang)} />
      <nav aria-label={t("browse.gift.occasions", s.lang)} className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        <Link prefetch={false} href="/gifts" aria-current={!active ? "page" : undefined} className={chip(!active)}>🎁 {t("browse.gift.all", s.lang)}</Link>
        {GIFT_OCCASIONS.map((o) => (
          <Link prefetch={false} key={o.slug} href={`/gifts?for=${o.slug}`} aria-current={active === o.slug ? "page" : undefined} className={chip(active === o.slug)}>
            <span aria-hidden>{o.emoji}</span>{t(`browse.gift.${o.slug}`, s.lang)}
          </Link>
        ))}
      </nav>
      {items.length ? (
        <section aria-labelledby="gift-results" className="space-y-4">
          <h2 id="gift-results" className="text-sm text-muted">{t("browse.gift.count", s.lang, { n: items.length })}</h2>
          <div className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4">{items.map((p, i) => <ProductCard key={p.id} p={p} lang={s.lang} eager={i < 2} defer={i >= 4} />)}</div>
        </section>
      ) : (
        <EmptyState emoji="🎁" title={t("browse.gift.empty", s.lang)} action={<Link href="/gifts" className={btn("primary")}>{t("browse.gift.all", s.lang)}</Link>} />
      )}
    </div>
  );
}
