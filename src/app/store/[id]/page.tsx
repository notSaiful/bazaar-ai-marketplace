import { notFound } from "next/navigation";
import { getCatalogue } from "@/modules/catalogue";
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
  return (
    <div className="space-y-8">
      <header><h1 className="text-3xl font-semibold tracking-tight">{seller.name}</h1><p className="mt-1 text-muted">{seller.tagline} · {seller.city}</p></header>
      {prods.length ? <div className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4">{prods.map((p, i) => <ProductCard key={p.id} p={p} seller={seller} lang={s.lang} eager={i < 2} defer={i >= 4} />)}</div> : <EmptyState title={t("shop.noProducts", s.lang)} />}
    </div>
  );
}
