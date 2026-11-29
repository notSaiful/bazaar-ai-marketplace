import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";
import { setShopStatusAction } from "./actions";
import { Badge, Card, EmptyState, PageHeader, btn, inputCls } from "@/components/ui";

export const metadata = { title: "Shops" };
export default async function Shops({ searchParams }: { searchParams: Promise<{ err?: string; msg?: string }> }) {
  const q = await searchParams; const a = await getAuth(); const pool = getPool();
  if (!a.user || a.user.role !== "admin" || !a.claims || !pool) return <EmptyState emoji="🛡️" title="Administrators only" />;
  const { shops, log } = await withUser(pool, a.claims, async (c) => ({
    shops: (await c.query(`select v.id, v.name, v.city, v.status, v.created_at, (select count(*)::int from products p where p.vendor_id = v.id) as products, (select pr.email from profiles pr join shop_members m on m.user_id = pr.id where m.vendor_id = v.id and m.role = 'owner' limit 1) as owner_email from vendors v order by (v.status = 'pending') desc, v.created_at desc`)).rows as { id: string; name: string; city: string | null; status: string; created_at: string; products: number; owner_email: string | null }[],
    log: (await c.query("select action, target, at from audit_log where action like 'vendor_status:%' order by at desc limit 8")).rows as { action: string; target: string; at: string }[],
  }));
  const pending = shops.filter((s) => s.status === "pending").length;
  return (
    <div className="space-y-8">
      <PageHeader title="Shops" sub={`${shops.length} registered · ${pending} waiting for approval`} />
      {q.msg && <p role="status" className="rounded-xl bg-ok/10 px-4 py-3 text-sm text-ok">{q.msg}</p>}
      {q.err && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{q.err}</p>}
      {!shops.length ? <EmptyState emoji="🏪" title="No shops yet" hint="Shops appear here when sellers register." /> : (
        <ul className="space-y-3">{shops.map((s) => (
          <li key={s.id}><Card className="flex flex-wrap items-center justify-between gap-4 p-4">
            <div><div className="font-medium">{s.name}</div><div className="text-xs text-muted">{s.city ?? "No city"} · {s.owner_email ?? "unknown owner"} · {s.products} product{s.products === 1 ? "" : "s"}</div></div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={s.status === "active" ? "ok" : s.status === "pending" ? "warn" : "bad"}>{s.status}</Badge>
              <form action={setShopStatusAction} className="flex items-center gap-2"><input type="hidden" name="id" value={s.id} /><input name="reason" placeholder="Reason (optional)" aria-label={`Reason for ${s.name}`} className={inputCls + " w-44"} />
                {s.status !== "active" && <button name="status" value="active" className={btn("primary", "sm")}>{s.status === "pending" ? "Approve" : "Reinstate"}</button>}
                {s.status === "pending" && <button name="status" value="suspended" className={btn("danger", "sm")}>Reject</button>}
                {s.status === "active" && <button name="status" value="suspended" className={btn("danger", "sm")}>Suspend</button>}
              </form>
            </div></Card></li>))}</ul>)}
      {log.length > 0 && <Card className="p-5"><h2 className="mb-2 text-sm font-semibold">Recent decisions (audit log)</h2><ul className="space-y-1 text-xs text-muted">{log.map((l, i) => <li key={i}>{new Date(l.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} · {l.action.replace("vendor_status:", "")}</li>)}</ul></Card>}
    </div>
  );
}
