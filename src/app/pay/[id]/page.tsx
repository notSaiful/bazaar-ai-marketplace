import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { db, getSeller } from "@/lib/store";
import { razorpayConfigured } from "@/lib/razorpay";
import { PayPanel } from "@/components/pay-panel";
import { EmptyState, PageHeader, btn } from "@/components/ui";
import { getSession } from "@/lib/session";
import { t } from "@/lib/i18n";
import type { Metadata } from "next";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";

export async function generateMetadata(): Promise<Metadata> {
  return { title: t("checkout.pay.meta", (await getSession()).lang) };
}
/** Real accounts: the order is read as the signed-in buyer (RLS), so someone else's checkout is simply not found. */
async function RealPay({ id }: { id: string }) {
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=/pay/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await withUser(pool, a.claims, async (c) => {
    const g = (await c.query("select id, total_paise::float8 as total, status, razorpay_order_id from order_groups where id = $1::uuid", [id])).rows[0] as { total: number; status: string; razorpay_order_id: string | null } | undefined;
    if (!g) return null;
    const sellers = (await c.query("select v.name, o.gross_paise::float8 as amount from orders o join vendors v on v.id = o.vendor_id where o.group_id = $1::uuid order by v.name", [id])).rows as { name: string; amount: number }[];
    return { g, sellers };
  });
  if (!data) notFound();
  if (data.g.status === "paid") redirect(`/account/orders/${id}?paid=1`);
  if (data.g.status !== "pending_payment") return <EmptyState emoji="⏱️" title={data.g.status === "expired" ? "This checkout has expired" : "That payment did not go through"} hint="Nothing was charged and the items were released. Your cart is saved." action={<Link href="/checkout" className={btn("primary")}>Try again</Link>} />;
  const rz = razorpayConfigured() && data.g.razorpay_order_id ? { keyId: process.env.RAZORPAY_KEY_ID!, orderId: data.g.razorpay_order_id } : undefined;
  return <div className="space-y-8"><PageHeader title="Review and pay" /><PayPanel groupId={id} total={data.g.total} sellers={data.sellers} razorpay={rz} /></div>;
}

export default async function PayPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ c?: string }> }) {
  const { id } = await params;
  if (authMode() === "supabase") return <RealPay id={id} />;
  const { lang } = await getSession();
  const g = db().groups.find((x) => x.id === id);
  if (!g) {
    // Agent pay links carry a signed claim; adopt it into this visitor's session via the claim route.
    const c = (await searchParams).c;
    if (c) redirect(`/api/claim?c=${encodeURIComponent(c)}`);
    notFound();
  }
  if (g.status === "paid") redirect(`/orders/${id}`);
  if (g.status !== "pending_payment")
    return <EmptyState emoji="⏱️" title={t(g.status === "expired" ? "checkout.pay.expired" : "checkout.pay.didntGoThrough", lang)} hint={t("checkout.pay.savedHint", lang)} action={<Link href="/checkout" className={btn("primary")}>{t("checkout.pay.backToCheckout", lang)}</Link>} />;
  const sellers = db().orders.filter((o) => o.groupId === id).map((o) => ({ name: getSeller(o.sellerId)?.name ?? "", amount: o.gross }));
  const rz = razorpayConfigured() && g.razorpayOrderId ? { keyId: process.env.RAZORPAY_KEY_ID!, orderId: g.razorpayOrderId } : undefined;
  return <div className="space-y-8"><PageHeader title={t("checkout.pay.title", lang)} /><PayPanel groupId={id} total={g.total} sellers={sellers} razorpay={rz} /></div>;
}
