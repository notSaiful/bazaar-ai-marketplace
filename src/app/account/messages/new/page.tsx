import { notFound, redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { Card, PageHeader, btn, inputCls } from "@/components/ui";
import { Flash } from "@/components/flash";
import { startConversationAction } from "../actions";

export const metadata = { title: "Message the shop" };
export default async function NewMessage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams; const shop = sp.shop ?? ""; const order = /^[0-9a-f-]{36}$/i.test(sp.order ?? "") ? sp.order : "";
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=${encodeURIComponent(`/account/messages/new?shop=${shop}${order ? `&order=${order}` : ""}`)}`);
  if (!/^[0-9a-f-]{36}$/i.test(shop)) notFound();
  const v = (await pool.query("select name from vendors where id = $1::uuid and status = 'active'", [shop])).rows[0] as { name: string } | undefined;
  if (!v) notFound();
  return (
    <div className="space-y-6">
      <PageHeader title={`Message ${v.name}`} sub={order ? `About your order #${order.slice(0, 8)}. The shop replies here.` : "Ask about a product or the shop. The shop replies here."} />
      <Flash sp={sp} />
      <Card className="p-5"><form action={startConversationAction} className="space-y-4"><input type="hidden" name="shop" value={shop} /><input type="hidden" name="order" value={order} />
        <label className="block text-sm"><span className="mb-1 block font-semibold">Subject</span><input name="subject" required minLength={3} maxLength={120} className={inputCls} placeholder="What is it about?" /></label>
        <label className="block text-sm"><span className="mb-1 block font-semibold">Message</span><textarea name="body" required rows={5} maxLength={2000} className={`${inputCls} h-auto py-2`} /></label>
        <p className="text-xs text-muted">Please do not share card numbers, passwords or OTPs. For refunds use “Return items” on the order; for help from Bazaar open a support ticket.</p>
        <button className={btn("primary")}>Send message</button></form></Card>
    </div>
  );
}
