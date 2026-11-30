import { authMode } from "@/lib/auth/config";
import { getShopCtx } from "@/lib/seller-shop";
import { listCoupons } from "@/modules/promotions/pg";
import { categoryList, shopProducts } from "@/modules/reels/pg";
import { PromotionsManager } from "@/components/promotions/manager";
import { Flash } from "@/components/flash";
import { EmptyState, PageHeader } from "@/components/ui";

export const metadata = { title: "Promotions" };
export default async function SellerPromotions({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Promotions" /><p className="rounded-xl border border-line p-5 text-sm text-muted">Shop coupons run on real accounts (PostgreSQL). The labelled demo has no coupons.</p></div>;
  const ctx = await getShopCtx("/seller/promotions");
  if (!ctx.canEdit) return <EmptyState emoji="🔒" title="Owners and managers manage coupons" hint="Your role in this shop can view them but not change them." />;
  const [list, cats, products] = await Promise.all([listCoupons(ctx.pool, ctx.claims, ctx.shop.id), categoryList(ctx.pool, ctx.claims), shopProducts(ctx.pool, ctx.claims, ctx.shop.id)]);
  return (
    <div className="space-y-6">
      <PageHeader title="Promotions" sub={`${ctx.shop.name}. Your own coupons, paid for by your shop: commission is charged on the discounted price.`} />
      <Flash sp={sp} />
      <PromotionsManager scope="shop" coupons={list.ok ? list.value : []} categories={cats} products={products.filter((p) => p.status === "live")} />
    </div>
  );
}
