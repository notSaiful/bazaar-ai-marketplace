import { getShopCtx } from "@/lib/seller-shop";
import { openConversation } from "@/modules/messaging/pg";
import { Card, PageHeader, btn, inputCls } from "@/components/ui";
import { Missing } from "@/components/missing";
import { Flash } from "@/components/flash";
import { Chat, Composer, ReportForm } from "@/components/messaging/parts";
import { blockAction, shopReplyAction, shopReportAction } from "../actions";

export const metadata = { title: "Conversation" };
export default async function SellerConversation({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams; const ctx = await getShopCtx(`/seller/messages/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <Missing what="conversation" />;
  const r = await openConversation(ctx.pool, ctx.claims, id);
  if (!r.ok || r.value.role !== "shop") return <Missing what="conversation" />;
  const v = r.value;
  return (
    <div className="space-y-6">
      <PageHeader title={v.conversation.subject} sub={`${v.conversation.customer ?? "Customer"}${v.conversation.order_id ? ` · order #${v.conversation.order_id.slice(0, 8)}` : ""}`} />
      <Flash sp={sp} />
      <Chat messages={v.messages} viewer="shop" />
      {ctx.canEdit ? <Card className="p-5"><Composer id={id} action={shopReplyAction} /></Card> : <Card className="p-4 text-sm text-muted">Owners and managers reply to customers.</Card>}
      {ctx.canEdit && (
        <form action={blockAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={id} /><input type="hidden" name="block" value={v.blocked ? "0" : "1"} />
          {!v.blocked && <input name="reason" maxLength={300} placeholder="Reason (optional, for your records)" aria-label="Reason" className={`${inputCls} w-72`} />}
          <button className={btn("outline", "sm")}>{v.blocked ? "Allow this customer to message again" : "Block this customer from messaging"}</button></form>)}
      <ReportForm id={id} action={shopReportAction} />
    </div>
  );
}
