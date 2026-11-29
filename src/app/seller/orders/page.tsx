import Link from "next/link";
import { db, NEXT } from "@/lib/store";
import { getSession } from "@/lib/session";
import { shortDate, shortId, cn } from "@/lib/utils";
import { fmtDate, t } from "@/lib/i18n";
import { advanceOrderAction } from "@/app/actions";
import { EmptyState, StatusPill, btn } from "@/components/ui";
import { formatINR } from "@/lib/money";
import { Flash } from "@/components/flash";
import { authMode } from "@/lib/auth/config";
import { RealSellerOrders } from "./real";

export async function generateMetadata() {
  const s = await getSession();
  return { title: t("nav.orders", s.lang) };
}
const TABS: [string, string, string[]][] = [["todo", "seller.orders.tab.todo", ["placed", "accepted", "packed"]], ["shipped", "seller.orders.tab.shipped", ["shipped"]], ["done", "seller.orders.tab.done", ["delivered", "refunded"]]];
const LABEL: Record<string, string> = { placed: "seller.orders.accept", accepted: "seller.orders.markPacked", packed: "seller.orders.markShipped", shipped: "seller.orders.markDelivered" };

export default async function SellerOrders({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() === "supabase") return <RealSellerOrders sp={sp} />;   // real accounts: PostgreSQL, never the demo store
  const s = await getSession();
  const L = s.lang;
  const hi = L === "hi";
  const d = db();
  const tab = sp.tab ?? "todo";
  const statuses = TABS.find((x) => x[0] === tab)?.[2] ?? TABS[0][2];
  const orders = d.orders.filter((o) => o.sellerId === s.sellerId && statuses.includes(o.status)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const date = (iso: string) => (L === "hi" ? fmtDate(iso, L) : shortDate(iso));
  const itemTitle = (productId: string, title: string) => (L === "hi" ? d.products.find((p) => p.id === productId)?.titleHi || title : title);
  return (
    <div className="space-y-6">
      <Flash sp={sp} />
      <div className="flex gap-2">{TABS.map(([k, l]) => <Link key={k} href={`/seller/orders?tab=${k}`} className={cn("rounded-full border px-4 py-1.5 text-sm", tab === k ? "border-accent text-accent" : "border-line text-muted hover:text-fg")}>{t(l, L)}</Link>)}</div>
      {!orders.length ? <EmptyState emoji="📭" title={t("seller.orders.empty", L)} /> : (
        <div className="overflow-hidden rounded-lg border border-line bg-surface">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("nav.orders", L)}</caption>
            <thead className="border-b border-line bg-surface2/60 text-left text-[11px] uppercase tracking-[0.1em] text-muted">
              <tr>
                <th className="px-4 py-2.5 font-semibold">{hi ? "ऑर्डर" : "Order"}</th>
                <th className="hidden px-4 py-2.5 font-semibold md:table-cell">{hi ? "ग्राहक" : "Customer"}</th>
                <th className="px-4 py-2.5 text-right font-semibold">{hi ? "कुल" : "Total"}</th>
                <th className="hidden px-4 py-2.5 text-right font-semibold lg:table-cell">{hi ? "आपको मिलेगा" : "You receive"}</th>
                <th className="px-4 py-2.5 text-right font-semibold">{hi ? "अगला कदम" : "Next step"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {orders.map((o) => {
                const g = d.groups.find((x) => x.id === o.groupId)!;
                const next = NEXT[o.status]?.[0];
                const bps = o.items[0]?.commissionBps ?? 0;
                return (
                  <tr key={o.id} className="align-top transition hover:bg-surface2/50">
                    <td className="px-4 py-3.5">
                      <div className="font-medium">{o.items.map((i) => `${i.qty}× ${itemTitle(i.productId, i.title)}`).join(", ")}</div>
                      <div className="mt-0.5 text-xs text-muted tabular-nums"><span className="font-mono">#{shortId(o.id)}</span> · {date(o.createdAt)}<span className="md:hidden"> · {g.customerName}, {g.city}</span></div>
                    </td>
                    <td className="hidden px-4 py-3.5 md:table-cell">{g.customerName}<div className="text-xs text-muted">{g.city}</div></td>
                    <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(o.gross)}{o.refunded > 0 && <div className="text-xs text-bad">{hi ? "वापसी" : "refunded"} {formatINR(o.refunded)}</div>}</td>
                    <td className="hidden px-4 py-3.5 text-right tabular-nums lg:table-cell"><span className="font-medium">{formatINR(o.payout)}</span><div className="text-xs text-muted">{hi ? `प्लेटफ़ॉर्म शुल्क ${bps / 100}% (${formatINR(o.commission)})` : `after ${bps / 100}% platform fee (${formatINR(o.commission)})`}</div></td>
                    <td className="px-4 py-3.5 text-right">
                      {next ? <form action={advanceOrderAction}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="to" value={next} /><button className={btn("primary", "sm")}>{t(LABEL[o.status], L)}</button></form> : <StatusPill status={o.status} lang={L} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
