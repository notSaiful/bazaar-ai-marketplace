import Link from "next/link";
import { notFound } from "next/navigation";
import { authMode } from "@/lib/auth/config";
import { getShopCtx } from "@/lib/seller-shop";
import { stockHistory } from "@/modules/seller-catalogue/pg";
import { EmptyState, PageHeader } from "@/components/ui";
import { cn } from "@/lib/utils";

export const metadata = { title: "Stock history" };
const REASON: Record<string, string> = { initial: "Opening stock", sale_reserved: "Sold (held at checkout)", reservation_released: "Checkout expired or abandoned", order_cancelled: "Order cancelled", order_refunded: "Order refunded", restock: "Restocked", damage: "Damaged or lost", shrinkage: "Shrinkage", correction: "Count correction", return_restock: "Return restocked", adjustment: "Adjustment", import: "File import", stock_added: "Stock added", converted_to_variants: "Moved to variants", variant_removed: "Variant removed" };
const when = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export default async function History({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  if (authMode() !== "supabase") notFound();
  const sp = await searchParams; const ctx = await getShopCtx("/seller/inventory");
  const rows = await stockHistory(ctx.pool, ctx.claims, sp.product ?? "", sp.variant || null);
  const first = rows[0] as ((typeof rows)[number] & { actor_name?: string | null }) | undefined;
  return (
    <div className="space-y-6">
      <Link href="/seller/inventory" className="text-sm text-muted hover:text-fg">← Inventory</Link>
      <PageHeader title="Stock history" sub={first ? `${first.title ?? ""}${first.sku ? ` · ${first.sku}` : ""}` : undefined} />
      {!rows.length ? <EmptyState emoji="🧾" title="No movements yet" hint="Every change to this item's stock is recorded here: sales, cancellations, restocks and corrections." /> : (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[560px] text-sm"><caption className="sr-only">Stock movements, newest first</caption>
            <thead className="bg-surface2 text-left text-xs text-muted"><tr><th className="px-3 py-2 font-medium">When</th><th className="px-3 py-2 text-right font-medium">Change</th><th className="px-3 py-2 text-right font-medium">Balance</th><th className="px-3 py-2 font-medium">Why</th><th className="px-3 py-2 font-medium">By</th></tr></thead>
            <tbody className="divide-y divide-line">{(rows as ((typeof rows)[number] & { actor_name?: string | null })[]).map((m) => (
              <tr key={m.id}><td className="whitespace-nowrap px-3 py-2 text-muted tabular-nums">{when(m.created_at)}</td>
                <td className={cn("px-3 py-2 text-right font-semibold tabular-nums", m.delta > 0 ? "text-ok" : "text-bad")}>{m.delta > 0 ? "+" : ""}{m.delta}</td><td className="px-3 py-2 text-right tabular-nums">{m.balance}</td>
                <td className="px-3 py-2">{REASON[m.reason] ?? m.reason}{m.note && <span className="text-muted"> · {m.note}</span>}{m.order_id && <> · <Link href={`/seller/orders/${m.order_id}`} className="underline hover:text-fg">order {m.order_id.slice(0, 8)}</Link></>}</td>
                <td className="px-3 py-2 text-muted">{m.actor_name ?? (m.actor ? "Team member" : "System")}</td></tr>))}</tbody>
          </table>
        </div>)}
    </div>
  );
}
