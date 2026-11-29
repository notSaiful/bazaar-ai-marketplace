import { headers, cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { getSeller } from "@/lib/store";
import { t } from "@/lib/i18n";
import { SwitchRole } from "@/components/gate";
import { EmptyState } from "@/components/ui";
import { SellerNotifier } from "@/components/seller-notifier";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { myShops } from "@/modules/seller-catalogue/pg";
import { ShopSwitcher } from "@/components/seller/shop-switcher";
import { SHOP_COOKIE } from "@/lib/seller-shop";
import { ShopStatusBanner } from "@/components/seller/status-banner";

/**
 * The one Seller Portal. Navigation lives in the workspace rail (side-nav.tsx); this layout only decides who may be here
 * and explains the shop's status. Real accounts come from the verified identity and the database; demo accounts from the demo store.
 */
export default async function SellerLayout({ children }: { children: React.ReactNode }) {
  const path = (await headers()).get("x-pathname") ?? "/seller";
  if (authMode() === "supabase") {
    const a = await getAuth();
    if (!a.user) redirect(`/login?next=${encodeURIComponent(path)}`);
    const pool = getPool(); const shops = pool && a.claims ? await myShops(pool, a.claims).catch(() => []) : [];
    // A signed-in customer without a shop goes to onboarding; everything else in the portal needs a shop membership.
    if (!shops.length && path !== "/seller/onboarding") redirect("/seller/onboarding");
    const want = (await cookies()).get(SHOP_COOKIE)?.value; const current = shops.find((x) => x.id === want) ?? shops[0];
    return (
      <div className="space-y-8">
        {shops.length > 1 && current && <ShopSwitcher shops={shops.map((x) => ({ id: x.id, name: x.name }))} current={current.id} />}
        {current && <ShopStatusBanner status={current.status} />}
        {children}
      </div>
    );
  }
  const s = await getSession();
  const L = s.lang;
  if (s.role !== "seller") return <EmptyState emoji="🏪" title={t("seller.gate.title", L)} hint={t("seller.gate.hint", L)} action={<SwitchRole role="seller" label={t("seller.gate.switch", L)} />} />;
  const seller = getSeller(s.sellerId)!;
  return (
    <div className="space-y-8">
      <div className="flex items-end justify-between gap-4"><div><div className="text-sm text-muted">{seller.city}</div><h1 className="text-2xl">{seller.name}</h1></div><a href="/seller/onboarding" className="text-sm font-semibold underline-offset-4 hover:underline">{t("seller.registerNewShop", L)}</a></div>
      <ShopStatusBanner status={seller.status} />
      {children}
      <SellerNotifier />
    </div>
  );
}
