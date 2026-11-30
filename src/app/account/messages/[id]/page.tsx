import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { openConversation } from "@/modules/messaging/pg";
import { Badge, Card, PageHeader } from "@/components/ui";
import { Flash } from "@/components/flash";
import { Chat, Composer, ReportForm } from "@/components/messaging/parts";
import { buyerReplyAction, buyerReportAction } from "../actions";

export const metadata = { title: "Conversation" };
export default async function BuyerConversation({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams; const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=/account/messages/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const r = await openConversation(pool, a.claims, id);
  if (!r.ok || r.value.role !== "buyer") notFound();   // someone else's conversation looks exactly like one that does not exist
  const v = r.value;
  return (
    <div className="space-y-6">
      <PageHeader title={v.conversation.subject} sub={`With ${v.conversation.shop}${v.conversation.order_id ? ` · order #${v.conversation.order_id.slice(0, 8)}` : ""}`} />
      <Flash sp={sp} />
      <Chat messages={v.messages} viewer="buyer" />
      {v.blocked ? <Card className="p-4 text-sm text-muted"><Badge tone="warn">Replies are turned off</Badge> This shop is not accepting more messages from you.</Card> : <Card className="p-5"><Composer id={id} action={buyerReplyAction} /></Card>}
      <ReportForm id={id} action={buyerReportAction} />
      <Link href="/account/messages" className="text-sm font-semibold underline">All messages</Link>
    </div>
  );
}
