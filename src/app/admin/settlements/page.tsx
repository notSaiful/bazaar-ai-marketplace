import { authMode } from "@/lib/auth/config";
import { adminCtx, call, financeSettings, settlements, type Candidate } from "@/modules/admin/pg";
import { formatINRExact } from "@/lib/money";
import { Badge, Card, EmptyState, PageHeader, btn, inputCls } from "@/components/ui";
import { Flash } from "@/components/flash";
import { Chips, TD, TH } from "@/components/admin/list-ui";
import { approveSettlementAction, confirmSettlementAction, createSettlementAction, failSettlementAction, financeSettingsAction } from "../finance-actions";

export const metadata = { title: "Settlements" };
const TABS = [["", "All"], ["pending_approval", "Waiting for approval"], ["approved", "Approved, transfer pending"], ["paid", "Paid"], ["failed", "Failed"]] as const;
const TONE: Record<string, "warn" | "accent" | "ok" | "bad"> = { pending_approval: "warn", approved: "accent", paid: "ok", failed: "bad" };
const LABEL: Record<string, string> = { pending_approval: "Waiting for approval", approved: "Approved: transfer not yet confirmed", paid: "Paid", failed: "Failed" };
const when = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

/**
 * Settlements: what each shop is owed, what can be paid today, and the lifecycle request, approval (a second administrator), transfer, confirmation.
 * Bazaar does not move money itself: "paid" means an administrator confirmed a transfer with a bank reference. Only that confirmation books the payout.
 */
export default async function Settlements({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Settlements" /><p className="rounded-xl border border-line p-5 text-sm text-muted">Settlement requests with approval, hold periods and payout confirmation run on real accounts (PostgreSQL). The labelled demo shows simulated payouts on the Money page.</p></div>;
  const ctx = await adminCtx("/admin/settlements");
  const status = TABS.some(([k]) => k === sp.status) ? sp.status : "";
  const [cands, list, settings] = await Promise.all([call<Candidate[]>(ctx, "admin_settlement_candidates"), settlements(ctx, status || undefined), financeSettings(ctx)]);
  const owed = cands.reduce((a, c) => a + c.owed, 0), eligible = cands.reduce((a, c) => a + c.eligible, 0);
  return (
    <div className="space-y-8">
      <PageHeader title="Settlements" sub="Paying shops for delivered orders. Creating or approving a settlement moves no money; only confirming a transfer does, and that books it in the ledger." />
      <Flash sp={sp} />
      <section className="grid gap-4 sm:grid-cols-3" aria-label="Totals">
        <div className="rounded-xl border-2 border-ink bg-surface p-4"><p className="text-xs font-semibold text-muted">Owed to shops (all paid orders not yet settled)</p><p className="mt-1 font-display text-3xl tabular-nums">{formatINRExact(owed)}</p></div>
        <div className="field-sun rounded-xl border-2 border-ink p-4"><p className="text-xs font-semibold">Payable today (delivered, past the {settings.hold_days}-day hold)</p><p className="mt-1 font-display text-3xl tabular-nums">{formatINRExact(eligible)}</p></div>
        <div className="rounded-xl border-2 border-ink bg-surface p-4"><p className="text-xs font-semibold text-muted">Approval rule</p><p className="mt-1 text-sm">{settings.payout_four_eyes ? "A different administrator must approve." : "One administrator can approve (single-admin mode)."}</p></div>
      </section>

      <section aria-labelledby="shops" className="space-y-3"><h2 id="shops" className="font-display text-2xl">By shop</h2>
        <Card className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm"><caption className="sr-only">What each shop is owed</caption>
          <thead className="border-b border-line bg-surface2/60"><tr><th className={TH}>Shop</th><th className={`${TH} text-right`}>Owed in total</th><th className={`${TH} text-right`}>Payable today</th><th className={`${TH} text-right`}>Paid so far</th><th className={TH}>Action</th></tr></thead>
          <tbody className="divide-y divide-line">{cands.map((c) => <tr key={c.id}><td className={TD}>{c.name}{c.status !== "active" && <> <Badge tone="bad">{c.status}</Badge></>}</td><td className={`${TD} text-right tabular-nums`}>{formatINRExact(c.owed)}</td><td className={`${TD} text-right tabular-nums`}>{formatINRExact(c.eligible)}<div className="text-xs text-muted">{c.eligible_orders} order{c.eligible_orders === 1 ? "" : "s"}</div></td><td className={`${TD} text-right tabular-nums text-muted`}>{formatINRExact(c.paid)}</td>
            <td className={TD}>{c.eligible_orders > 0 ? <form action={createSettlementAction}><input type="hidden" name="vendor" value={c.id} /><button className={btn("outline", "sm")}>Create settlement</button></form> : <span className="text-xs text-muted">Nothing payable yet</span>}</td></tr>)}
            {!cands.length && <tr><td colSpan={5} className="px-4 py-6 text-center text-muted">No shops yet.</td></tr>}</tbody></table></Card>
      </section>

      <section aria-labelledby="list" className="space-y-3"><h2 id="list" className="font-display text-2xl">Settlements</h2>
        <Chips items={TABS} current={status} base="/admin/settlements" params={{ status }} name="status" />
        {!list.length ? <EmptyState emoji="🏦" title="No settlements here" hint="Create one from the table above when a shop has delivered orders past the hold." /> : (
          <ul className="space-y-3">{list.map((s) => (
            <li key={s.id}><Card className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3"><div><span className="font-semibold">{s.shop}</span> · <span className="font-display text-xl tabular-nums">{formatINRExact(s.amount)}</span> · {s.order_count} order{s.order_count === 1 ? "" : "s"}<div className="text-xs text-muted">Requested {when(s.created_at)}</div></div><Badge tone={TONE[s.status]}>{LABEL[s.status]}</Badge></div>
              {s.status === "paid" && <p className="text-sm text-muted">Confirmed as {s.mode === "simulated_test" ? "a simulated test payout" : "a manual bank transfer"}, reference <span className="font-mono text-fg">{s.provider_ref}</span>.</p>}
              {s.status === "failed" && <p className="text-sm text-bad">Failed: {s.failure_reason}</p>}
              {s.status === "pending_approval" && (
                <div className="flex flex-wrap items-center gap-2">
                  <form action={approveSettlementAction}><input type="hidden" name="id" value={s.id} /><button className={btn("primary", "sm")} disabled={settings.payout_four_eyes && s.requested_by === ctx.userId} title={settings.payout_four_eyes && s.requested_by === ctx.userId ? "You requested this: another administrator must approve it" : undefined}>Approve</button></form>
                  {settings.payout_four_eyes && s.requested_by === ctx.userId && <span className="text-xs text-muted">You requested this one, so another administrator must approve it.</span>}
                </div>)}
              {s.status === "approved" && (
                <form action={confirmSettlementAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={s.id} />
                  <label className="text-sm"><span className="mb-1 block font-semibold">How was it sent?</span><select name="mode" className={`${inputCls} w-52`} defaultValue="manual_bank_transfer"><option value="manual_bank_transfer">Bank transfer, done outside Bazaar</option><option value="simulated_test">Simulated (test only)</option></select></label>
                  <label className="text-sm"><span className="mb-1 block font-semibold">Bank reference</span><input name="ref" required className={`${inputCls} w-52`} placeholder="UTR or provider reference" /></label>
                  <button className={btn("primary", "sm")}>I sent it: record as paid</button></form>)}
              {(s.status === "pending_approval" || s.status === "approved") && (
                <form action={failSettlementAction} className="flex flex-wrap items-center gap-2"><input type="hidden" name="id" value={s.id} /><input name="reason" required placeholder="Reason to mark failed or cancel" aria-label="Reason" className={`${inputCls} w-72`} /><button className={btn("outline", "sm")}>Mark failed / cancel</button></form>)}
            </Card></li>))}</ul>)}
      </section>

      <Card className="space-y-3 p-5"><h2 className="font-display text-2xl">Settlement rules</h2>
        <form action={financeSettingsAction} className="flex flex-wrap items-end gap-4">
          <label className="text-sm"><span className="mb-1 block font-semibold">Hold after delivery (days)</span><input name="hold_days" type="number" min={0} max={60} defaultValue={settings.hold_days} className={`${inputCls} w-32`} /></label>
          <label className="flex items-center gap-2 pb-2 text-sm font-semibold"><input type="checkbox" name="four_eyes" defaultChecked={settings.payout_four_eyes} className="size-4" /> A second administrator must approve</label>
          <button className={btn("outline", "md")}>Save</button>
        </form>
        <p className="text-xs text-muted">The hold is the return window: an order becomes payable that many days after delivery. Changes are written to the audit log.</p>
      </Card>
    </div>
  );
}
