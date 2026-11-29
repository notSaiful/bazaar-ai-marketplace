import { getShopCtx } from "@/lib/seller-shop";
import { earningRows, overview } from "@/modules/seller-portal/pg";
import { formatINR, formatINRExact } from "@/lib/money";
import { Badge, Card, EmptyState, PageHeader, Stat, StatusPill } from "@/components/ui";

const when = (d: string) => new Date(d).toLocaleDateString("en-IN", { dateStyle: "medium" });

/** Earnings for a real shop: every figure is read from the order and settlement tables as the signed-in member; the fee and your payout are shown on each order. */
export async function RealEarnings() {
  const { pool, claims, shop } = await getShopCtx("/seller/earnings");
  const [o, rows] = await Promise.all([overview(pool, claims, shop.id), earningRows(pool, claims, shop.id)]);
  return (
    <div className="space-y-8">
      <PageHeader title="Earnings" sub={`${shop.name}. Payouts are made after delivery; in test mode no real money moves.`} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Ready for payout" value={formatINR(o.money.ready)} tone="ok" hint="Delivered, not yet paid out" />
        <Stat label="Waiting for delivery" value={formatINR(o.money.pending)} hint="Placed, packed or shipped" />
        <Stat label="Paid out" value={formatINR(o.money.paid)} />
      </div>
      {!rows.length ? <EmptyState title="No orders yet" hint="Orders and the platform fee on each appear here as customers pay." /> : (
        <Card className="overflow-x-auto" tabIndex={0}>
          <table className="w-full min-w-[760px] text-sm">
            <caption className="sr-only">Earnings by order</caption>
            <thead className="border-b border-line text-left text-xs text-muted"><tr><th className="p-3">Order</th><th className="p-3">Items</th><th className="p-3 text-right">Order total</th><th className="p-3 text-right">Platform fee</th><th className="p-3 text-right">You receive</th><th className="p-3">Status</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.id} className={r.status === "refunded" || r.status === "cancelled" ? "line-through decoration-muted/50" : ""}>
                  <td className="p-3"><span className="font-mono">#{r.id.slice(0, 8)}</span><div className="text-xs text-muted">{when(r.created_at)}</div></td>
                  <td className="p-3">{r.items}</td>
                  <td className="p-3 text-right tabular-nums">{formatINRExact(r.gross)}</td>
                  <td className="p-3 text-right tabular-nums text-muted">−{formatINRExact(r.commission)}</td>
                  <td className="p-3 text-right font-semibold tabular-nums">{formatINRExact(r.payout)}</td>
                  <td className="p-3"><div className="flex flex-wrap gap-1"><StatusPill status={r.status} />{r.settled && <Badge tone="ok">paid out</Badge>}</div></td>
                </tr>))}
            </tbody>
          </table>
        </Card>)}
    </div>
  );
}
