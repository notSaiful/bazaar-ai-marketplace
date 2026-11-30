import { authMode } from "@/lib/auth/config";
import { getShopCtx } from "@/lib/seller-shop";
import { sellerReturns, STATUS_LABEL } from "@/modules/returns/pg";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { Flash } from "@/components/flash";
import { Chips } from "@/components/admin/list-ui";
import { DecideForm, Photos, ReceiveForm, ReturnBadge, ReturnSummary } from "@/components/returns/parts";
import { decideReturnAction, receiveReturnAction } from "./actions";

export const metadata = { title: "Returns" };
const TABS = [["", "All"], ["requested", "To decide"], ["approved", "Approved"], ["shipped_back", "On the way back"], ["refunded", "Refunded"], ["rejected", "Declined"]] as const;
export default async function SellerReturns({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Returns" /><p className="rounded-xl border border-line p-5 text-sm text-muted">Returns and refunds run on real accounts (PostgreSQL). The labelled demo has no return flow.</p></div>;
  const ctx = await getShopCtx("/seller/returns");
  const status = TABS.some(([k]) => k === sp.status) ? sp.status : "";
  const list = await sellerReturns(ctx.pool, ctx.claims, ctx.shop.id, status || undefined);
  const rows = list.ok ? list.value : [];
  return (
    <div className="space-y-6">
      <PageHeader title="Returns" sub={`${ctx.shop.name}. Customers can return delivered items for a few days. A refund reduces your payout and the commission in proportion.`} />
      <Flash sp={sp} />
      <Chips items={TABS} current={status} base="/seller/returns" params={{ status }} name="status" />
      {!list.ok && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{list.error}</p>}
      {!rows.length ? <EmptyState emoji="↩️" title="No returns here" hint="Return requests from your customers appear here, with their photos, and you decide what happens next." /> : (
        <ul className="space-y-3">{rows.map((r) => (
          <li key={r.id}><Card className="space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3"><ReturnSummary r={r} who={<> · {r.customer}{r.city ? `, ${r.city}` : ""}</>} /><ReturnBadge status={r.status} /></div>
            <Photos ids={(r.photos as string[]) ?? []} />
            {ctx.canEdit && r.status === "requested" && <DecideForm id={r.id} action={decideReturnAction} />}
            {ctx.canEdit && (r.status === "approved" || r.status === "shipped_back") && <>
              {r.status === "approved" && <p className="text-xs text-muted">{STATUS_LABEL.approved}. You can also record the parcel as received before the customer adds tracking.</p>}
              <ReceiveForm r={r} action={receiveReturnAction} /></>}
            {!ctx.canEdit && <p className="text-xs text-muted">Owners and managers decide on returns.</p>}
          </Card></li>))}</ul>)}
    </div>
  );
}
