import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";
import { Card, EmptyState, PageHeader, btn } from "@/components/ui";
import { markNotificationsReadAction } from "./actions";

export const metadata = { title: "Notifications" };
const when = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

/** Order updates for the signed-in user: shoppers hear about acceptance, shipping, failed delivery and refunds; shop members hear about new orders. */
export default async function Notifications() {
  if (authMode() !== "supabase") notFound();
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect("/login?next=/account/notifications");
  const rows = await withUser(pool, a.claims, async (c) => (await c.query("select id, kind, title, body, order_id, read_at, created_at from notifications order by id desc limit 100")).rows as { id: number; kind: string; title: string; body: string | null; order_id: string | null; read_at: string | null; created_at: string }[]);
  const unread = rows.filter((r) => !r.read_at).length;
  // Alerts meant for shop members (kind starts with "seller_" or is a new order) open the seller page; the rest open the shopper's orders.
  const SELLER_KINDS = new Set(["order_placed", "seller_order_cancelled", "seller_order_expired"]);
  const href = (r: { kind: string; order_id: string | null }) => (r.order_id && SELLER_KINDS.has(r.kind) ? `/seller/orders/${r.order_id}` : r.order_id ? "/account/orders" : "/account/orders");
  return (
    <div className="space-y-6">
      <PageHeader title="Notifications" sub={unread ? `${unread} unread` : "You are all caught up"} action={unread ? <form action={markNotificationsReadAction}><button className={btn("outline", "sm")}>Mark all as read</button></form> : undefined} />
      {!rows.length ? <EmptyState emoji="🔔" title="Nothing yet" hint="Order updates appear here: when a seller accepts, ships or delivers, and when something needs your attention." /> : (
        <ul className="space-y-2">{rows.map((r) => (
          <li key={r.id}><Link href={href(r)}><Card className="flex items-start gap-3 p-4 transition hover:border-accent">
            <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${r.read_at ? "bg-transparent" : "bg-accent"}`} />
            <span className="min-w-0 flex-1"><span className={`block text-sm ${r.read_at ? "" : "font-semibold"}`}>{r.title}{!r.read_at && <span className="sr-only"> (unread)</span>}</span>{r.body && <span className="block truncate text-sm text-muted">{r.body}</span>}</span>
            <span className="shrink-0 text-xs text-muted tabular-nums">{when(r.created_at)}</span></Card></Link></li>))}</ul>)}
    </div>
  );
}
