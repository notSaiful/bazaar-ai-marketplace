import { notFound, redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";
import { Card, PageHeader, StatusPill } from "@/components/ui";
import { formatINR } from "@/lib/money";

export const metadata = { title: "Order" };
export default async function OrderDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=/account/orders/${id}`);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  // Only columns a buyer may read are selected, and RLS limits the rows to this user's own order.
  const data = await withUser(pool, a.claims, async (c) => {
    const g = (await c.query("select id, total_paise::float8 as total, status, created_at, address, city from order_groups where id = $1::uuid", [id])).rows[0];
    if (!g) return null;
    const orders = (await c.query("select o.id, o.status, o.gross_paise::float8 as gross, o.refunded_paise::float8 as refunded, v.name as shop from orders o join vendors v on v.id = o.vendor_id where o.group_id = $1::uuid order by v.name", [id])).rows as { id: string; status: string; gross: number; refunded: number; shop: string }[];
    const items = (await c.query("select i.order_id, i.title, i.qty, i.line_total_paise::float8 as line from order_items i join orders o on o.id = i.order_id where o.group_id = $1::uuid order by i.title", [id])).rows as { order_id: string; title: string; qty: number; line: number }[];
    return { g, orders, items };
  });
  if (!data) notFound(); // someone else's order looks exactly like one that does not exist
  return (
    <div className="space-y-6">
      <PageHeader title={`Order ${id.slice(0, 8)}`} sub={`${new Date(data.g.created_at).toLocaleDateString("en-IN", { dateStyle: "long" })} · ${data.g.address ?? ""}, ${data.g.city ?? ""}`} />
      <div className="grid gap-4 lg:grid-cols-2">{data.orders.map((o) => (
        <Card key={o.id} className="space-y-3 p-5"><div className="flex items-center justify-between"><div className="font-semibold">{o.shop}</div><StatusPill status={o.status} /></div>
          <ul className="space-y-1 text-sm">{data.items.filter((i) => i.order_id === o.id).map((i, n) => <li key={n} className="flex justify-between"><span>{i.qty} × {i.title}</span><span className="tabular-nums">{formatINR(i.line)}</span></li>)}</ul>
          {o.refunded > 0 && <p className="text-sm text-muted">Refunded {formatINR(o.refunded)}</p>}</Card>))}</div>
      <p className="text-right text-sm font-semibold">Total {formatINR(data.g.total)}</p>
    </div>
  );
}
