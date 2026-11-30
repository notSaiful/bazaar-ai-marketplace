import Link from "next/link";
import { adminCtx, call, rows, type SellerRow } from "@/modules/admin/pg";
import { formatINR, formatINRExact } from "@/lib/money";
import { Badge, Card, EmptyState, PageHeader, btn, inputCls } from "@/components/ui";
import { Flash } from "@/components/flash";
import { TD, TH } from "@/components/admin/list-ui";
import { setShopStatusAction } from "../shops/actions";

const when = (d: string) => new Date(d).toLocaleDateString("en-IN", { dateStyle: "medium" });
const tone = (s: string) => (s === "active" ? "ok" : s === "pending" ? "warn" : "bad") as "ok" | "warn" | "bad";

/** Shops: the application queue first, then every shop with its real performance, exposure and approval history. */
export async function RealAdminSellers({ sp }: { sp: Record<string, string> }) {
  const ctx = await adminCtx("/admin/sellers");
  const [shops, decisions] = await Promise.all([call<SellerRow[]>(ctx, "admin_sellers_overview"),
    rows<{ action: string; at: string; shop: string | null }>(ctx, "select a.action, a.at, v.name as shop from audit_log a left join vendors v on v.id::text = a.target where a.action like 'vendor_status:%' order by a.id desc limit 10")]);
  const pending = shops.filter((s) => s.status === "pending");
  const rest = shops.filter((s) => s.status !== "pending");
  const decide = (s: SellerRow) => (
    <form action={setShopStatusAction} className="flex flex-wrap items-center gap-2"><input type="hidden" name="id" value={s.id} />
      <input name="reason" placeholder="Reason (optional)" aria-label={`Reason for ${s.name}`} className={`${inputCls} w-44`} />
      {s.status !== "active" && <button name="status" value="active" className={btn("primary", "sm")}>{s.status === "pending" ? "Approve" : "Reinstate"}</button>}
      {s.status === "pending" && <button name="status" value="suspended" className={btn("danger", "sm")}>Reject</button>}
      {s.status === "active" && <button name="status" value="suspended" className={btn("danger", "sm")}>Suspend</button>}
    </form>);
  return (
    <div className="space-y-8">
      <PageHeader title="Shops" sub={`${shops.length} registered · ${pending.length} waiting for approval. Revenue and commission count paid orders that were not cancelled or refunded.`} />
      <Flash sp={sp} />
      {pending.length > 0 && (
        <section aria-labelledby="apps" className="space-y-3"><h2 id="apps" className="font-display text-2xl">Applications</h2>
          <ul className="space-y-3">{pending.map((s) => <li key={s.id}><Card className="flex flex-wrap items-center justify-between gap-4 border-2 border-ink p-4"><div><div className="font-semibold">{s.name}</div><div className="text-xs text-muted">{s.city ?? "No city"} · {s.owner_email ?? "unknown owner"} · applied {when(s.created_at)} · {s.live_products} live products</div></div>{decide(s)}</Card></li>)}</ul></section>)}
      {!rest.length && !pending.length ? <EmptyState emoji="🏪" title="No shops yet" hint="Shops appear here when sellers register." /> : rest.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full min-w-[1000px] text-sm"><caption className="sr-only">Shops</caption>
            <thead className="border-b border-line bg-surface2/60"><tr><th className={TH}>Shop</th><th className={`${TH} text-right`}>Orders</th><th className={`${TH} text-right`}>Revenue</th><th className={`${TH} text-right`}>Commission</th><th className={`${TH} text-right`}>Refunded</th><th className={`${TH} text-right`}>Owed to shop</th><th className={TH}>Health</th><th className={TH}>Decision</th></tr></thead>
            <tbody className="divide-y divide-line">{rest.map((s) => (
              <tr key={s.id}>
                <td className={TD}><Link href={`/admin/orders?shop=${s.id}`} className="font-semibold underline-offset-4 hover:underline">{s.name}</Link> <Badge tone={tone(s.status)}>{s.status}</Badge><div className="text-xs text-muted">{s.city ?? "No city"} · {s.owner_email ?? "unknown owner"} · {s.live_products} live products</div>
                  {s.approvals.length > 0 && <details className="mt-1 text-xs text-muted"><summary className="cursor-pointer">Approval history</summary><ul className="mt-1 space-y-0.5">{s.approvals.map((a, i) => <li key={i}>{when(a.at)} · {a.action.replace("vendor_status:", "").replace("->", " to ")}</li>)}</ul></details>}</td>
                <td className={`${TD} text-right tabular-nums`}>{s.orders}</td>
                <td className={`${TD} text-right tabular-nums`}>{formatINR(s.gmv)}</td>
                <td className={`${TD} text-right tabular-nums`}>{formatINRExact(s.commission)}</td>
                <td className={`${TD} text-right tabular-nums ${s.refunded ? "text-bad" : "text-muted"}`}>{formatINRExact(s.refunded)}<div className="text-xs text-muted">{s.cancelled_or_refunded} cancelled or refunded</div></td>
                <td className={`${TD} text-right tabular-nums`}>{formatINRExact(s.payable)}{s.open_settlements > 0 && <div className="text-xs text-muted"><Link href="/admin/settlements" className="underline">{s.open_settlements} open settlement{s.open_settlements === 1 ? "" : "s"}</Link></div>}</td>
                <td className={TD}>{s.exceptions > 0 ? <Link href={`/admin/orders?shop=${s.id}&exception=any`} className="font-semibold text-bad underline-offset-4 hover:underline">{s.exceptions} order exception{s.exceptions === 1 ? "" : "s"}</Link> : <span className="text-ok">No exceptions</span>}</td>
                <td className={TD}>{decide(s)}</td>
              </tr>))}</tbody></table>
        </div>)}
      {decisions.length > 0 && (
        <section aria-labelledby="dec" className="space-y-2"><h2 id="dec" className="font-display text-2xl">Recent decisions</h2>
          <ul className="divide-y divide-line rounded-xl border border-line bg-surface text-sm">{decisions.map((d, i) => <li key={i} className="flex flex-wrap gap-x-3 px-4 py-2"><span className="tabular-nums text-muted">{new Date(d.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span><span className="font-semibold">{d.shop ?? "a shop"}</span><span>{d.action.replace("vendor_status:", "").replace("->", " to ")}</span></li>)}</ul>
          <p className="text-xs text-muted">From the audit log. Every approval, rejection, suspension and reinstatement is recorded with the administrator.</p></section>)}
    </div>
  );
}
