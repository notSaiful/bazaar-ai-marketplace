import { authMode } from "@/lib/auth/config";
import { adminCtx, categoryOptions } from "@/modules/admin/pg";
import { listCoupons } from "@/modules/promotions/pg";
import { PromotionsManager } from "@/components/promotions/manager";
import { Flash } from "@/components/flash";
import { PageHeader } from "@/components/ui";

export const metadata = { title: "Promotions" };
export default async function AdminPromotions({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Promotions" /><p className="rounded-xl border border-line p-5 text-sm text-muted">Coupons, per-customer limits, discount allocation across sellers and redemption history run on real accounts (PostgreSQL).</p></div>;
  const ctx = await adminCtx("/admin/promotions");
  const [list, cats] = await Promise.all([listCoupons(ctx.pool, ctx.claims, null), categoryOptions(ctx)]);
  return (
    <div className="space-y-6">
      <PageHeader title="Promotions" sub="Marketplace-wide coupons, paid for by the platform. Sellers keep their full payout; the discount is booked as promotional expense." />
      <Flash sp={sp} />
      <PromotionsManager scope="platform" coupons={list.ok ? list.value : []} categories={cats} products={[]} />
    </div>
  );
}
