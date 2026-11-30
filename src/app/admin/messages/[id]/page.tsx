import Link from "next/link";
import { adminCtx } from "@/modules/admin/pg";
import { adminConversation } from "@/modules/messaging/pg";
import { Badge, PageHeader } from "@/components/ui";
import { Missing } from "@/components/missing";
import { Chat } from "@/components/messaging/parts";

export const metadata = { title: "Reported conversation" };
/** Read-only, for moderation of a reported conversation. Administrators cannot post in it. */
export default async function AdminConversation({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; const ctx = await adminCtx(`/admin/messages/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <Missing what="conversation" />;
  const r = await adminConversation(ctx.pool, ctx.claims, id);
  if (!r.ok) return <Missing what="conversation" />;
  const c = r.value.conversation;
  return (
    <div className="space-y-6">
      <PageHeader title={c.subject} sub={`${c.shop} and ${c.customer}`} action={c.blocked ? <Badge tone="bad">Customer is blocked by the shop</Badge> : undefined} />
      <Chat messages={r.value.messages} viewer="admin" />
      <Link href="/admin/support" className="text-sm font-semibold underline">Back to support</Link>
    </div>
  );
}
