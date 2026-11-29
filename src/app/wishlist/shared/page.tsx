import type { Metadata } from "next";
import Link from "next/link";
import { getSession } from "@/lib/session";
import { getProduct, isVisible } from "@/lib/store";
import { t } from "@/lib/i18n";
import type { Product } from "@/lib/types";
import { ProductCard } from "@/components/product-card";
import { SaveAllToWishlist } from "@/components/wishlist-share";
import { EmptyState, PageHeader, btn } from "@/components/ui";

// The ids come from a shared link, so treat them as untrusted: well-formed, real and visible products only.
const ID = /^p_[a-z0-9_]{1,40}$/i;
type SP = Promise<{ ids?: string | string[] }>;

export async function generateMetadata(): Promise<Metadata> {
  return { title: t("browse.wish.sharedTitle", (await getSession()).lang), robots: { index: false } };
}

export default async function SharedWishlistPage({ searchParams }: { searchParams: SP }) {
  const s = await getSession();
  const raw = (await searchParams).ids;
  const ids = [...new Set((Array.isArray(raw) ? raw[0] : raw ?? "").split(",").filter((x) => ID.test(x)))].slice(0, 50);
  const items = ids.map((id) => getProduct(id)).filter((p): p is Product => !!p && isVisible(p));
  const shop = s.role === "customer";
  return (
    <div className="space-y-8">
      <PageHeader
        title={t("browse.wish.sharedTitle", s.lang)}
        sub={items.length ? t("browse.wish.sharedSub", s.lang, { n: items.length }) : undefined}
        action={items.length && shop ? <SaveAllToWishlist ids={items.map((p) => p.id)} /> : undefined}
      />
      {items.length === 0 ? (
        <EmptyState emoji="♡" title={t("browse.wish.sharedEmpty", s.lang)} hint={t("shop.wish.emptyHint", s.lang)} action={<Link href="/search" className={btn("primary")}>{t("shop.wish.browse", s.lang)}</Link>} />
      ) : (
        <div className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4">{items.map((p, i) => <ProductCard key={p.id} p={p} lang={s.lang} eager={i < 2} defer={i >= 4} />)}</div>
      )}
    </div>
  );
}
