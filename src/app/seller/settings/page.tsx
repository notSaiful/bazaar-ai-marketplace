import { authMode } from "@/lib/auth/config";
import { getShopCtx } from "@/lib/seller-shop";
import { getSettings } from "@/modules/shopops/pg";
import { Card, PageHeader } from "@/components/ui";
import { Flash } from "@/components/flash";
import { SettingsForm } from "@/components/shopops/settings-form";

export const metadata = { title: "Shop settings" };
export default async function SellerSettings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Shop settings" /><p className="rounded-xl border border-line p-5 text-sm text-muted">Shop settings run on real accounts (PostgreSQL). The labelled demo has fixed sample shops.</p></div>;
  const ctx = await getShopCtx("/seller/settings");
  const r = await getSettings(ctx.pool, ctx.claims, ctx.shop.id);
  if (!r.ok) return <p role="alert" className="text-bad">{r.error}</p>;
  const owner = r.value.role === "owner";
  return (
    <div className="space-y-6">
      <PageHeader title="Shop settings" sub={owner ? `${ctx.shop.name}. What shoppers and the marketplace see.` : `${ctx.shop.name}. Only the owner can change these.`} />
      <Flash sp={sp} />
      <Card className="p-5"><SettingsForm s={r.value} readOnly={!owner} /></Card>
      <Card className="space-y-1 p-5 text-sm text-muted"><h2 className="font-display text-xl text-fg">Fixed by the marketplace</h2><p>Commission, settlement hold and the return window are set by Bazaar administrators. Your current commission rules are shown under Earnings.</p></Card>
    </div>
  );
}
