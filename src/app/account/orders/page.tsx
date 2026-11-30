import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";
import { Card, EmptyState, PageHeader, StatusPill, btn } from "@/components/ui";
import { formatINR } from "@/lib/money";

export const metadata = { title: "My orders" };
export default async function MyOrders() {
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect("/login?next=/account/orders");
  // Row-level security decides what this user may see: their own order groups, nothing else.
  const groups = await withUser(pool, a.claims, async (c) => (await c.query(
    `select g.id, g.total_paise::float8 as total, g.status, g.created_at, (select count(*)::int from orders o where o.group_id = g.id) as sellers, group_fulfilment(g.id) as master from order_groups g order by g.created_at desc limit 50`)).rows as { id: string; total: number; status: string; created_at: string; sellers: number; master: string | null }[]);
  return (
    <div className="space-y-6">
      <PageHeader title="My orders" action={<span className="flex gap-2"><Link href="/account/returns" className={btn("outline", "sm")}>My returns</Link><Link href="/account/messages" className={btn("outline", "sm")}>Messages</Link><Link href="/account/support" className={btn("outline", "sm")}>Help</Link></span>} />
      {!groups.length ? <EmptyState emoji="📦" title="No orders yet" hint="Orders you place while signed in appear here." /> : (
        <ul className="space-y-3">{groups.map((g) => (
          <li key={g.id}><Link href={`/account/orders/${g.id}`}><Card className="flex flex-wrap items-center justify-between gap-3 border-2 border-ink p-4 transition hover:bg-sun/20">
            <div><div className="font-medium">Order {g.id.slice(0, 8)}</div><div className="text-xs text-muted">{new Date(g.created_at).toLocaleDateString("en-IN", { dateStyle: "medium" })} · {g.sellers} seller{g.sellers === 1 ? "" : "s"}</div></div>
            <div className="flex items-center gap-3"><StatusPill status={g.status === "paid" ? (g.master ?? "placed") : g.status} /><span className="font-display text-xl tabular-nums">{formatINR(g.total)}</span></div></Card></Link></li>))}</ul>)}
    </div>
  );
}
