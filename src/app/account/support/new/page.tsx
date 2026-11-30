import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";
import { CATEGORY_CHOICES } from "@/modules/support/pg";
import { Card, PageHeader, btn, inputCls } from "@/components/ui";
import { Flash } from "@/components/flash";
import { createTicketAction } from "../actions";

export const metadata = { title: "New support ticket" };
export default async function NewTicket({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams; const order = /^[0-9a-f-]{36}$/i.test(sp.order ?? "") ? sp.order : "";
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=${encodeURIComponent(`/account/support/new${order ? `?order=${order}` : ""}`)}`);
  // Only this customer's own orders are listed (row security), most recent first.
  const orders = (await withUser(pool, a.claims, (c) => c.query("select o.id, v.name as shop, o.status::text as status, o.created_at from orders o join vendors v on v.id = o.vendor_id join order_groups g on g.id = o.group_id where g.status = 'paid' order by o.created_at desc limit 30"))).rows as { id: string; shop: string; status: string; created_at: string }[];
  return (
    <div className="space-y-6">
      <PageHeader title="New support ticket" sub="Tell us what happened. If it is about an order, choose it so we can see its status and tracking." />
      <Flash sp={sp} />
      <Card className="p-5"><form action={createTicketAction} encType="multipart/form-data" className="space-y-4">
        <label className="block text-sm"><span className="mb-1 block font-semibold">About which order? (optional)</span><select name="order" defaultValue={order} className={inputCls}><option value="">Not about an order</option>
          {orders.map((o) => <option key={o.id} value={o.id}>#{o.id.slice(0, 8)} · {o.shop} · {o.status.replace("_", " ")} · {new Date(o.created_at).toLocaleDateString("en-IN")}</option>)}</select></label>
        <label className="block text-sm"><span className="mb-1 block font-semibold">What is it about?</span><select name="category" required defaultValue="" className={inputCls}><option value="" disabled>Choose one</option>{CATEGORY_CHOICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="block text-sm"><span className="mb-1 block font-semibold">Title</span><input name="subject" required minLength={3} maxLength={120} className={inputCls} placeholder="A few words" /></label>
        <label className="block text-sm"><span className="mb-1 block font-semibold">Details</span><textarea name="body" required rows={5} maxLength={4000} className={`${inputCls} h-auto py-2`} /></label>
        <label className="block text-sm"><span className="mb-1 block font-semibold">Photos (optional, up to 6, JPEG/PNG/WebP, 2 MB each)</span><input name="photos" type="file" multiple accept="image/jpeg,image/png,image/webp" className="text-sm" /></label>
        <p className="text-xs text-muted">For a refund, use &quot;Return items&quot; on the delivered order. Support cannot move money from a ticket, but can help you with the steps.</p>
        <button className={btn("primary")}>Open ticket</button></form></Card>
    </div>
  );
}
