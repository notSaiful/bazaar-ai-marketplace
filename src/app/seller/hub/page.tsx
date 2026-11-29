import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";
import { registerShopAction } from "./actions";
import { Badge, Card, PageHeader, btn, inputCls } from "@/components/ui";

export const metadata = { title: "My shop" };
export default async function Hub({ searchParams }: { searchParams: Promise<{ err?: string; msg?: string }> }) {
  const q = await searchParams; const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect("/login?next=/seller/hub");
  const shops = await withUser(pool, a.claims, async (c) => (await c.query(
    `select v.id, v.name, v.city, v.status, m.role from vendors v join shop_members m on m.vendor_id = v.id and m.user_id = auth.uid() order by v.created_at`)).rows as { id: string; name: string; city: string | null; status: string; role: string }[]);
  return (
    <div className="space-y-8">
      <PageHeader title="My shop" sub={a.user.email ?? undefined} />
      {q.msg && <p role="status" className="rounded-xl bg-ok/10 px-4 py-3 text-sm text-ok">{q.msg}</p>}
      {q.err && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{q.err}</p>}
      {shops.map((s) => (
        <Card key={s.id} className="space-y-3 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><div className="text-lg font-semibold">{s.name}</div><div className="text-sm text-muted">{s.city ?? "No city yet"} · you are {s.role === "owner" ? "the owner" : `a ${s.role}`}</div></div><Badge tone={s.status === "active" ? "ok" : s.status === "pending" ? "warn" : "bad"}>{s.status === "pending" ? "waiting for approval" : s.status}</Badge></div>
          {s.status === "pending" && <p className="text-sm text-muted">The marketplace team reviews every new shop. You can sign in and wait; nothing you publish is visible to shoppers until it is approved.</p>}
          {s.status === "suspended" && <p className="text-sm text-bad">This shop is suspended. Contact support.</p>}
          {s.status === "active" && <Link href="/seller/growth" className={btn("primary")}>Open Growth Studio</Link>}
        </Card>))}
      {!shops.length && (
        <Card className="p-6"><h2 className="mb-1 text-base font-semibold">Register your shop</h2><p className="mb-4 text-sm text-muted">Tell us the name shoppers will see. A new shop is reviewed before it goes live.</p>
          <form action={registerShopAction} className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm"><span className="mb-1 block text-muted">Shop name</span><input name="name" required minLength={2} maxLength={80} className={inputCls} /></label>
            <label className="text-sm"><span className="mb-1 block text-muted">City</span><input name="city" maxLength={60} className={inputCls} /></label>
            <div className="sm:col-span-2"><button className={btn("primary")}>Register shop</button></div>
          </form></Card>)}
    </div>
  );
}
