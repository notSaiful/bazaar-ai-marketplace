import { getShopCtx } from "@/lib/seller-shop";
import { ticketDetail } from "@/modules/support/pg";
import { Card, PageHeader } from "@/components/ui";
import { Missing } from "@/components/missing";
import { Flash } from "@/components/flash";
import { Photos } from "@/components/returns/parts";
import { ReplyForm, TicketHeaderCard, Thread } from "@/components/support/parts";
import { sellerReplyAction } from "../actions";

export const metadata = { title: "Support ticket" };
export default async function SellerTicket({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams; const ctx = await getShopCtx(`/seller/support/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <Missing what="ticket" />;
  const r = await ticketDetail(ctx.pool, ctx.claims, id);
  if (!r.ok || r.value.role !== "seller") return <Missing what="ticket" />;
  const d = r.value;
  return (
    <div className="space-y-6">
      <PageHeader title={d.ticket.subject} sub={`Support ticket #${d.ticket.no}`} />
      <Flash sp={sp} />
      <TicketHeaderCard d={d} />
      <Thread messages={d.messages} viewer="seller" />
      <Photos ids={d.photos} base="/api/support/media" />
      {d.ticket.status === "closed" ? <Card className="p-4 text-sm text-muted">This ticket is closed.</Card> : ctx.canEdit ? <Card className="p-5"><h2 className="mb-3 font-display text-xl">Reply to the customer</h2><ReplyForm id={id} action={sellerReplyAction} /></Card> : <Card className="p-4 text-sm text-muted">Owners and managers reply to tickets.</Card>}
    </div>
  );
}
