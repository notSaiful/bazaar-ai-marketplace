import { getSession } from "@/lib/session";
import { SwitchRole } from "@/components/gate";
import { EmptyState } from "@/components/ui";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { redirect } from "next/navigation";

/**
 * The platform Admin Control Centre: privileged governance, separate from the Seller Portal. Navigation is the workspace rail.
 * Real accounts must hold the administrator role (set by the server in app_metadata, never by the account holder); nobody reaches it through a shop membership.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  if (authMode() === "supabase") {
    const a = await getAuth();
    if (!a.user) redirect("/login?next=/admin");
    if (a.user.role !== "admin") return <EmptyState emoji="🛡️" title="Administrators only" hint="Your account does not have the administrator role. Roles are granted by the marketplace operator, not by the account holder." />;
    return <div className="space-y-8"><h1 className="sr-only">Admin Control Centre</h1><div className="min-w-0">{children}</div></div>;
  }
  const s = await getSession();
  if (s.role !== "admin") return <EmptyState emoji="🛡️" title="Admin" hint="Switch to the admin view to approve sellers, review orders and check the money." action={<SwitchRole role="admin" label="Switch to admin (demo)" />} />;
  return <div className="space-y-8"><h1 className="sr-only">Admin Control Centre</h1><div className="min-w-0">{children}</div></div>;
}
