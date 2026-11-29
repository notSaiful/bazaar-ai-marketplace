import Link from "next/link";
import { redirect } from "next/navigation";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";
import { Badge, Card, EmptyState, PageHeader, btn, inputCls } from "@/components/ui";
import { Flash } from "@/components/flash";
import { Thumb } from "@/components/seller/thumb";
import { formatINR } from "@/lib/money";
import { reviewProductAction, setReviewRequiredAction } from "./actions";

export const metadata = { title: "Product review" };
const when = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export default async function ProductReview({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  if (authMode() !== "supabase") redirect("/admin");   // demo mode keeps its own overview
  const sp = await searchParams; const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool || a.user.role !== "admin") redirect("/admin");
  const { rows, required } = await withUser(pool, a.claims, async (c) => ({
    rows: (await c.query(`select p.id, p.title, p.description, p.category, p.price_paise::float8 as price, p.stock, p.has_variants, p.images, p.submitted_at, v.name as shop, v.status as shop_status,
        (select count(*)::int from product_variants x where x.product_id = p.id and x.status = 'active') as variants, (select count(*)::int from order_items i where i.product_id = p.id) as sold
        from products p join vendors v on v.id = p.vendor_id where p.status = 'pending_review' order by p.submitted_at nulls last, p.created_at limit 100`)).rows as
      { id: string; title: string; description: string | null; category: string; price: number; stock: number; has_variants: boolean; images: string[]; submitted_at: string | null; shop: string; shop_status: string; variants: number; sold: number }[],
    required: (await c.query("select product_review_required() as r")).rows[0].r as boolean }));
  return (
    <div className="space-y-6">
      <PageHeader title="Product review" sub={required ? "New and edited products wait here for approval." : "Review is off: products go live when shops publish them."} />
      <Flash sp={sp} />
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="max-w-xl text-sm"><div className="font-medium">Require approval before products go live</div><p className="text-muted">When on, a shop&apos;s new products and edits to a live product&apos;s name, description or category wait in this queue. Price and stock changes never wait.</p></div>
        <form action={setReviewRequiredAction}><input type="hidden" name="on" value={String(!required)} /><button className={btn(required ? "outline" : "primary")}>{required ? "Turn review off" : "Turn review on"}</button></form>
      </Card>
      {!rows.length ? <EmptyState emoji="✅" title="Nothing waiting" hint={required ? "New submissions appear here as shops publish." : "With review off, products go straight to the shop."} /> : (
        <ul className="space-y-4">{rows.map((p) => (
          <li key={p.id}><Card className="grid gap-4 p-5 sm:grid-cols-[7rem_1fr]">
            <Thumb src={p.images[0]} className="aspect-square w-full" />
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h2 className="text-base font-semibold">{p.title}</h2><p className="text-sm text-muted">{p.shop} · {p.category} · {p.has_variants ? `from ${formatINR(p.price)}, ${p.variants} variants` : formatINR(p.price)} · {p.images.length} photo{p.images.length === 1 ? "" : "s"}{p.submitted_at ? ` · submitted ${when(p.submitted_at)}` : ""}</p></div>
                {p.sold > 0 ? <Badge tone="neutral">Edit of a product with sales</Badge> : p.shop_status !== "active" ? <Badge tone="warn">Shop {p.shop_status}</Badge> : null}</div>
              <p className="line-clamp-3 text-sm text-muted">{p.description || "No description."}</p>
              <form action={reviewProductAction} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="id" value={p.id} />
                <label className="min-w-0 flex-1 text-xs text-muted">Note to the shop (required to reject)<input name="note" maxLength={500} placeholder="e.g. Photos are blurry; please add a clear front view" className={`${inputCls} mt-1`} /></label>
                <button name="decision" value="approve" className={btn("primary")}>Approve</button>
                <button name="decision" value="reject" className={btn("outline")}>Reject</button>
              </form>
              <Link href={`/product/${p.id}`} className="text-xs text-muted underline hover:text-fg">Preview as shown in the shop (may be hidden until approved)</Link>
            </div></Card></li>))}</ul>)}
    </div>
  );
}
