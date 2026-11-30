import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { REASONS, returnOptions } from "@/modules/returns/pg";
import { Card, EmptyState, PageHeader, btn, inputCls } from "@/components/ui";
import { Flash } from "@/components/flash";
import { formatINRExact } from "@/lib/money";
import { requestReturnAction } from "../actions";

export const metadata = { title: "Return items" };
export default async function NewReturn({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams; const order = sp.order ?? "";
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=${encodeURIComponent(`/account/returns/new?order=${order}`)}`);
  if (!/^[0-9a-f-]{36}$/i.test(order)) notFound();
  const o = await returnOptions(pool, a.claims, order);
  if (!o.ok) notFound();
  const opt = o.value;
  const until = opt.open_until ? new Date(opt.open_until).toLocaleDateString("en-IN", { dateStyle: "long" }) : "";
  return (
    <div className="space-y-6">
      <PageHeader title="Return items" sub={`Order ${order.slice(0, 8)}${opt.eligible ? `. You can return items until ${until}.` : ""}`} />
      <Flash sp={sp} />
      {!opt.eligible ? <EmptyState emoji="⏳" title="This order cannot be returned" hint={opt.status !== "delivered" ? "Returns open once the order is delivered." : opt.settled ? "This order has already been paid out to the seller. Please contact support." : "The return window for this order has closed."} action={<Link href={`/account/orders`} className={btn("outline", "sm")}>Back to orders</Link>} /> : (
        <form action={requestReturnAction} encType="multipart/form-data" className="space-y-5"><input type="hidden" name="order" value={order} />
          <Card className="space-y-3 p-5"><h2 className="font-display text-xl">What are you returning?</h2>
            <ul className="space-y-2">{opt.items.filter((i) => i.returnable > 0).map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-line p-3">
                <label className="flex items-center gap-3 text-sm font-semibold"><input type="checkbox" name="item" value={i.id} className="size-4" /> {i.title}<span className="font-normal text-muted">{formatINRExact(i.paid_each)} each</span></label>
                <label className="flex items-center gap-2 text-sm">Quantity <select name={`qty_${i.id}`} className={`${inputCls} w-20`} defaultValue="1">{Array.from({ length: i.returnable }, (_, n) => <option key={n + 1} value={n + 1}>{n + 1}</option>)}</select></label>
              </li>))}</ul></Card>
          <Card className="space-y-4 p-5"><h2 className="font-display text-xl">Why?</h2>
            <label className="block text-sm"><span className="mb-1 block font-semibold">Reason</span><select name="reason" className={inputCls} required defaultValue="">
              <option value="" disabled>Choose a reason</option>{REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label className="block text-sm"><span className="mb-1 block font-semibold">Details (optional)</span><textarea name="details" rows={3} maxLength={1000} className={`${inputCls} h-auto py-2`} placeholder="What went wrong?" /></label>
            <label className="block text-sm"><span className="mb-1 block font-semibold">Photos (optional, up to 4, JPEG/PNG/WebP, 2 MB each)</span><input name="photos" type="file" multiple accept="image/jpeg,image/png,image/webp" className="text-sm" /></label>
          </Card>
          <p className="text-sm text-muted">The seller reviews your request. If approved you send the items back and add the tracking number. The refund is recorded when they receive and check the parcel; it returns to your original payment method.</p>
          <button className={btn("primary")}>Send return request</button>
        </form>)}
    </div>
  );
}
