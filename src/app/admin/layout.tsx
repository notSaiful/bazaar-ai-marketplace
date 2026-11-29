import { getSession } from "@/lib/session";
import { PortalNav } from "@/components/portal-nav";
import { SwitchRole } from "@/components/gate";
import { EmptyState } from "@/components/ui";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { redirect } from "next/navigation";

const NAV = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/sellers", label: "Sellers" },
  { href: "/admin/orders", label: "Orders" },
  { href: "/admin/ledger", label: "Money" },
];
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  if (authMode() === "supabase") {
    const a = await getAuth();
    if (!a.user) redirect("/login?next=/admin");
    if (a.user.role !== "admin") return <EmptyState emoji="🛡️" title="Administrators only" hint="Your account does not have the administrator role. Roles are granted by the marketplace operator, not by the account holder." />;
    return <div className="space-y-8"><h1 className="sr-only">Admin</h1><PortalNav items={[{ href: "/admin/shops", label: "Shops" }, { href: "/admin/products", label: "Product review" }]} /><div className="min-w-0">{children}</div></div>;
  }
  const s = await getSession();
  if (s.role !== "admin") return <EmptyState emoji="🛡️" title="Admin" hint="Switch to the admin view to approve sellers, review orders and check the money." action={<SwitchRole role="admin" label="Switch to admin" />} />;
  return <div className="space-y-8"><h1 className="sr-only">Admin</h1><div className="lg:hidden"><PortalNav items={NAV} /></div><div className="min-w-0">{children}</div></div>;
}
