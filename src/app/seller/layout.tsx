import { getSession } from "@/lib/session";
import { getSeller } from "@/lib/store";
import { t } from "@/lib/i18n";
import { PortalNav } from "@/components/portal-nav";
import { SwitchRole } from "@/components/gate";
import { EmptyState } from "@/components/ui";
import { SellerNotifier } from "@/components/seller-notifier";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getPool } from "@/lib/pg";
import { myShops } from "@/modules/seller-catalogue/pg";
import { ShopSwitcher } from "@/components/seller/shop-switcher";
import { SHOP_COOKIE } from "@/lib/seller-shop";

const NAV = [
  { href: "/seller", key: "nav.home" },
  { href: "/seller/products", key: "nav.products" },
  { href: "/seller/orders", key: "nav.orders" },
  { href: "/seller/earnings", key: "nav.earnings" },
  { href: "/seller/growth", key: "seller.nav.growth" },
  { href: "/seller/ads", key: "seller.nav.ads" },
];

export default async function SellerLayout({ children }: { children: React.ReactNode }) {
  if (authMode() === "supabase") {
    // Real accounts: the shell comes from the verified identity and the database, never from demo data.
    const a = await getAuth();
    if (!a.user) redirect("/login?next=/seller/hub");
    const pool = getPool(); const shops = pool && a.claims ? await myShops(pool, a.claims).catch(() => []) : [];
    const want = (await cookies()).get(SHOP_COOKIE)?.value; const current = shops.find((x) => x.id === want) ?? shops[0];
    return (
      <div className="space-y-8">
        <PortalNav items={[{ href: "/seller/hub", label: "Shop" }, { href: "/seller/orders", label: "Orders" }, { href: "/seller/products", label: "Products" }, { href: "/seller/inventory", label: "Inventory" }, { href: "/seller/growth", label: "Growth" }]} />
        {shops.length > 1 && current && <ShopSwitcher shops={shops.map((x) => ({ id: x.id, name: x.name }))} current={current.id} />}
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
      <div className="flex items-end justify-between gap-4"><div><div className="text-sm text-muted">{seller.city}</div><h1 className="text-xl font-semibold">{seller.name}</h1></div><a href="/seller/onboarding" className="text-sm text-muted hover:text-fg">{t("seller.registerNewShop", L)}</a></div>
      <div className="lg:hidden"><PortalNav items={NAV.map((n) => ({ href: n.href, label: t(n.key, L) }))} /></div>
      {seller.status === "pending" && <p className="rounded-xl bg-warn/10 px-4 py-3 text-sm text-warn">{t("seller.banner.pending", L)}</p>}
      {seller.status === "suspended" && <p className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{t("seller.banner.suspended", L)}</p>}
      {children}
      <SellerNotifier />
    </div>
  );
}
