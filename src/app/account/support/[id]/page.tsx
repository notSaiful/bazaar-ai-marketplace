import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { ticketDetail } from "@/modules/support/pg";
import { Card, PageHeader } from "@/components/ui";
import { Flash } from "@/components/flash";
import { Photos } from "@/components/returns/parts";
import { ReplyForm, TicketHeaderCard, Thread } from "@/components/support/parts";
import { customerReplyAction } from "../actions";

export const metadata = { title: "Support ticket" };
export default async function TicketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams; const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=/account/support/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const r = await ticketDetail(pool, a.claims, id);
  if (!r.ok || r.value.role !== "customer") notFound();   // someone else's ticket looks exactly like one that does not exist
  const d = r.value;
  return (
    <div className="space-y-6">
      <PageHeader title={d.ticket.subject} sub={`Support ticket #${d.ticket.no}`} />
      <Flash sp={sp} />
      <TicketHeaderCard d={d} />
      <Thread messages={d.messages} viewer="customer" />
      <Photos ids={d.photos} base="/api/support/media" />
      {d.ticket.order_id && <p className="text-sm"><Link href={`/account/orders`} className="font-semibold underline">Your orders</Link> · for a refund use “Return items” on the delivered order.</p>}
      {d.ticket.status === "closed" ? <Card className="p-4 text-sm text-muted">This ticket is closed. <Link href="/account/support/new" className="font-semibold underline">Open a new one</Link> if you still need help.</Card> : (
        <Card className="p-5"><h2 className="mb-3 font-display text-xl">{d.ticket.status === "resolved" ? "Not solved? Reply to reopen" : "Reply"}</h2><ReplyForm id={id} action={customerReplyAction} photos /></Card>)}
    </div>
  );
}
