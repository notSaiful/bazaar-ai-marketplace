import { authMode } from "@/lib/auth/config";
import { adminCtx } from "@/modules/admin/pg";
import { adminRefunds, adminReturns } from "@/modules/returns/pg";
import { formatINRExact } from "@/lib/money";
import { Badge, Card, EmptyState, PageHeader, btn, inputCls } from "@/components/ui";
import { Flash } from "@/components/flash";
import { Chips, Pager, TD, TH } from "@/components/admin/list-ui";
import { DecideForm, ReceiveForm, ReturnBadge, ReturnSummary, when } from "@/components/returns/parts";
import { adminDecideAction, adminReceiveAction, confirmRefundAction } from "./actions";

export const metadata = { title: "Returns and refunds" };
const TABS = [["", "All"], ["requested", "To decide"], ["approved", "Approved"], ["shipped_back", "On the way back"], ["refunded", "Refunded"], ["rejected", "Declined"]] as const;
const PROVIDER: Record<string, [string, "warn" | "ok" | "accent"]> = { pending_provider: ["Provider not yet confirmed", "warn"], confirmed: ["Provider returned the money", "ok"], simulated: ["Simulated (test)", "accent"] };

/** Every return and every refund across all shops. An administrator can step in on any return; refunds stay "not yet confirmed" until someone records the provider's reference. */
export default async function AdminReturns({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Returns and refunds" /><p className="rounded-xl border border-line p-5 text-sm text-muted">Returns and refunds run on real accounts (PostgreSQL). The labelled demo has no return flow.</p></div>;
  const ctx = await adminCtx("/admin/returns");
  const status = TABS.some(([k]) => k === sp.status) ? sp.status : ""; const page = Math.max(1, Number(sp.page) || 1);
  const [rets, refs] = await Promise.all([adminReturns(ctx.pool, ctx.claims, status || undefined, page), adminRefunds(ctx.pool, ctx.claims)]);
  const rows = rets.ok ? rets.value.rows : []; const refunds = refs.ok ? refs.value.rows : [];
  return (
    <div className="space-y-8">
      <PageHeader title="Returns and refunds" sub="Customer returns across all shops. A refund is booked in the ledger the moment it is recorded; the payment provider's side is confirmed separately." />
      <Flash sp={sp} />
      <section aria-labelledby="rets" className="space-y-3"><h2 id="rets" className="font-display text-2xl">Returns</h2>
        <Chips items={TABS} current={status} base="/admin/returns" params={{ status }} name="status" />
        {!rows.length ? <EmptyState emoji="↩️" title="No returns here" /> : <ul className="space-y-3">{rows.map((r) => (
          <li key={r.id}><Card className="space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3"><ReturnSummary r={r} who={<> · {r.shop}</>} /><ReturnBadge status={r.status} /></div>
            {Number(r.photos) > 0 && <p className="text-xs text-muted">{String(r.photos)} photo(s) attached; the shop and the customer can see them.</p>}
            {r.status === "requested" && <DecideForm id={r.id} action={adminDecideAction} />}
            {(r.status === "approved" || r.status === "shipped_back") && <ReceiveForm r={r} action={adminReceiveAction} />}
          </Card></li>))}</ul>}
        {rets.ok && <Pager base="/admin/returns" params={{ status }} page={page} total={rets.value.total} size={25} />}
      </section>
      <section aria-labelledby="refs" className="space-y-3"><h2 id="refs" className="font-display text-2xl">Refunds</h2>
        <Card className="overflow-x-auto"><table className="w-full min-w-[860px] text-sm"><caption className="sr-only">Item-level refunds</caption>
          <thead className="border-b border-line bg-surface2/60"><tr><th className={TH}>When</th><th className={TH}>Shop</th><th className={`${TH} text-right`}>Refunded</th><th className={`${TH} text-right`}>Commission reversed</th><th className={`${TH} text-right`}>Shop payout reduced</th><th className={TH}>Payment provider</th></tr></thead>
          <tbody className="divide-y divide-line">{refunds.map((f) => (
            <tr key={f.id}><td className={TD}>{when(f.created_at)}<div className="font-mono text-xs text-muted">#{f.order_id.slice(0, 8)}</div></td><td className={TD}>{f.shop}</td>
              <td className={`${TD} text-right tabular-nums`}>{formatINRExact(f.amount)}</td><td className={`${TD} text-right tabular-nums`}>{formatINRExact(f.commission_share)}</td><td className={`${TD} text-right tabular-nums`}>{formatINRExact(f.payable_share)}{f.promo_share > 0 && <div className="text-xs text-muted">incl. {formatINRExact(f.promo_share)} promo</div>}</td>
              <td className={TD}><Badge tone={PROVIDER[f.provider_status][1]}>{PROVIDER[f.provider_status][0]}</Badge>{f.provider_ref && <div className="mt-1 font-mono text-xs">{f.provider_ref}</div>}
                {f.provider_status === "pending_provider" && (
                  <form action={confirmRefundAction} className="mt-2 flex flex-wrap items-center gap-2"><input type="hidden" name="id" value={f.id} />
                    <select name="mode" aria-label="How" className={`${inputCls} w-36`} defaultValue="confirmed"><option value="confirmed">Provider paid it</option><option value="simulated">Simulated (test)</option></select>
                    <input name="ref" required aria-label="Provider reference" placeholder="Reference" className={`${inputCls} w-40`} /><button className={btn("outline", "sm")}>Record</button></form>)}</td></tr>))}
            {!refunds.length && <tr><td colSpan={6} className="px-4 py-6 text-center text-muted">No refunds yet.</td></tr>}</tbody></table></Card>
      </section>
    </div>
  );
}
