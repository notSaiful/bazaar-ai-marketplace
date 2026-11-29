import type { Metadata } from "next";
import { CheckoutForm, type CheckoutDefaults } from "@/components/checkout";
import { PageHeader } from "@/components/ui";
import { getSession } from "@/lib/session";
import { t } from "@/lib/i18n";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";

export async function generateMetadata(): Promise<Metadata> {
  return { title: t("checkout.checkout", (await getSession()).lang) };
}
export default async function CheckoutPage() {
  const s = await getSession();
  if (authMode() !== "supabase") return <div className="space-y-8"><PageHeader title={t("checkout.form.title", s.lang)} /><CheckoutForm /></div>;
  // Real account: start from the customer's own saved addresses (read as them), never from a demo identity.
  const a = await getAuth(); const pool = getPool();
  const saved: CheckoutDefaults[] = a.claims && pool ? await withUser(pool, a.claims, async (c) => (await c.query("select label, name, phone, line1 as address, city, pincode from addresses order by is_default desc, created_at desc limit 8")).rows as CheckoutDefaults[]) : [];
  const first = saved[0] ?? { name: a.user?.displayName ?? "", phone: "", address: "", city: "", pincode: "" };
  return <div className="space-y-8"><PageHeader title={t("checkout.form.title", s.lang)} /><CheckoutForm real defaults={first} saved={saved} /></div>;
}
