import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getSql } from "@/lib/pg";
import { razorpayConfigured } from "@/lib/razorpay";
import { Card, EmptyState, btn } from "@/components/ui";
import { formatINR } from "@/lib/money";

export const metadata = { title: "Pay", robots: { index: false } };

export default async function PayFunnel({ params }: { params: Promise<{ slug: string; group: string }> }) {
  const { slug, group } = await params;
  const sql = getSql();
  if (!sql || !/^[0-9a-f-]{36}$/.test(group)) notFound();
  const visitor = (await cookies()).get("gv")?.value;
  const g = (await sql.query<{ total: number; status: string; visitor: string | null }>("select total_paise::float8 as total, status, attribution->>'visitor' as visitor from order_groups where id = $1::uuid", [group]))[0];
  if (!g || !visitor || g.visitor !== visitor) notFound(); // only the visitor who started this checkout can see it
  if (g.status === "paid") redirect(`/c/${slug}/thanks/${group}`);
  if (g.status !== "pending_payment") return <EmptyState emoji="⌛" title="This checkout has expired" hint="The items were released. Go back to the page to start again." action={<a href={`/c/${slug}`} className={btn("primary")}>Back to the page</a>} />;
  const items = await sql.query<{ title: string; qty: number; line: number }>("select i.title, i.qty, i.line_total_paise::float8 as line from order_items i join orders o on o.id = i.order_id where o.group_id = $1::uuid order by i.title", [group]);
  return (
    <div className="mx-auto max-w-md space-y-6">
      <h1 className="text-2xl font-semibold">Review and pay</h1>
      <Card className="space-y-2 p-5">{items.map((i, n) => <div key={n} className="flex justify-between text-sm"><span>{i.qty} × {i.title}</span><span className="tabular-nums">{formatINR(i.line)}</span></div>)}<div className="flex justify-between border-t border-line pt-2 font-semibold"><span>Total</span><span className="tabular-nums">{formatINR(g.total)}</span></div></Card>
      {razorpayConfigured()
        ? <p className="rounded-xl bg-warn/10 px-4 py-3 text-sm text-warn">Live card payment is not wired to this page yet, so it cannot take payment. No money moves.</p>
        : <form action="/api/growth/pay" method="post" className="space-y-3"><input type="hidden" name="slug" value={slug} /><input type="hidden" name="group" value={group} /><button className={btn("primary", "lg")}>Pay {formatINR(g.total)} (test mode)</button><p className="text-xs text-muted">Test mode: no real money moves. The order, stock and ledger are real database records.</p></form>}
    </div>
  );
}
