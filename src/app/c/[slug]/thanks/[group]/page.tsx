import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getSql } from "@/lib/pg";
import { Card } from "@/components/ui";
import { formatINR } from "@/lib/money";

export const metadata = { title: "Order confirmed", robots: { index: false } };

export default async function Thanks({ params }: { params: Promise<{ slug: string; group: string }> }) {
  const { slug, group } = await params;
  const sql = getSql();
  if (!sql || !/^[0-9a-f-]{36}$/.test(group)) notFound();
  const visitor = (await cookies()).get("gv")?.value;
  const g = (await sql.query<{ total: number; status: string; visitor: string | null; address: string; city: string }>("select total_paise::float8 as total, status, attribution->>'visitor' as visitor, address, city from order_groups where id = $1::uuid", [group]))[0];
  if (!g || !visitor || g.visitor !== visitor) notFound();
  // Buyer view: items, totals and status only. No commission, payout or seller financials are selected.
  const orders = await sql.query<{ id: string; shop: string; status: string }>("select o.id, v.name as shop, o.status from orders o join vendors v on v.id = o.vendor_id where o.group_id = $1::uuid", [group]);
  const items = await sql.query<{ title: string; qty: number; line: number }>("select i.title, i.qty, i.line_total_paise::float8 as line from order_items i join orders o on o.id = i.order_id where o.group_id = $1::uuid order by i.title", [group]);
  return (
    <div className="mx-auto max-w-md space-y-6">
      <div><h1 className="text-2xl font-semibold">{g.status === "paid" ? "Order confirmed" : "Payment pending"}</h1><p className="text-sm text-muted">{orders.map((o) => `${o.shop}: ${o.status.replace("_", " ")}`).join(" · ")}</p></div>
      <Card className="space-y-2 p-5">{items.map((i, n) => <div key={n} className="flex justify-between text-sm"><span>{i.qty} × {i.title}</span><span className="tabular-nums">{formatINR(i.line)}</span></div>)}<div className="flex justify-between border-t border-line pt-2 font-semibold"><span>{g.status === "paid" ? "Paid" : "Total"}</span><span className="tabular-nums">{formatINR(g.total)}</span></div></Card>
      <p className="text-sm text-muted">Delivering to {g.address}, {g.city}. <a href={`/c/${slug}`} className="text-accent hover:underline">Back to the page</a></p>
    </div>
  );
}
