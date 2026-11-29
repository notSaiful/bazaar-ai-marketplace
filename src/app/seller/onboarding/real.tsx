import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { myShops } from "@/modules/seller-catalogue/pg";
import { Badge, Card, PageHeader, btn, inputCls } from "@/components/ui";
import { registerShopAction } from "./real-actions";

/** Register a shop (real accounts). Shows the account's shops with their review status; a new shop starts pending and only an administrator can approve it. */
export async function RealOnboarding({ sp }: { sp: Record<string, string> }) {
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect("/login?next=/seller/onboarding");
  const shops = await myShops(pool, a.claims);
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <PageHeader title={shops.length ? "Register another shop" : "Open your shop"} sub={a.user.email ?? undefined} />
      {sp.err && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{sp.err}</p>}
      {shops.length > 0 && (
        <Card className="divide-y divide-line">
          {shops.map((s) => <div key={s.id} className="flex items-center justify-between gap-3 p-4"><span className="font-semibold">{s.name}</span><Badge tone={s.status === "active" ? "ok" : s.status === "pending" ? "warn" : "bad"}>{s.status === "pending" ? "waiting for approval" : s.status}</Badge></div>)}
        </Card>)}
      <Card className="p-6">
        <h2 className="font-display text-2xl">Tell us about the shop</h2>
        <p className="mb-4 mt-1 text-sm text-muted">The name shoppers will see. A new shop is reviewed by the marketplace team before it goes live, and you can prepare your catalogue while you wait.</p>
        <form action={registerShopAction} className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm"><span className="mb-1 block font-semibold">Shop name</span><input name="name" required minLength={2} maxLength={80} className={inputCls} /></label>
          <label className="text-sm"><span className="mb-1 block font-semibold">City</span><input name="city" maxLength={60} className={inputCls} /></label>
          <div className="sm:col-span-2"><button className={btn("primary", "lg")}>Register shop</button></div>
        </form>
      </Card>
    </div>
  );
}
