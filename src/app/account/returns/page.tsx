import Link from "next/link";
import { redirect } from "next/navigation";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { customerReturns } from "@/modules/returns/pg";
import { Card, EmptyState, PageHeader, btn } from "@/components/ui";
import { Flash } from "@/components/flash";
import { Photos, ReturnBadge, ReturnSummary } from "@/components/returns/parts";

export const metadata = { title: "My returns" };
export default async function MyReturns({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="My returns" /><p className="rounded-xl border border-line p-5 text-sm text-muted">Returns run on real accounts. The labelled demo has no return flow.</p></div>;
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect("/login?next=/account/returns");
  const rows = await customerReturns(pool, a.claims);
  return (
    <div className="space-y-6">
      <PageHeader title="My returns" sub="Start a return from an order that has been delivered. You can return it for a few days after delivery." action={<Link href="/account/orders" className={btn("outline", "sm")}>My orders</Link>} />
      <Flash sp={sp} />
      {!rows.length ? <EmptyState emoji="📦" title="No returns yet" hint="When an order is delivered, a Return items button appears on it while the return window is open." /> : (
        <ul className="space-y-3">{rows.map((r) => (
          <li key={r.id}><Card className="space-y-3 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><ReturnSummary r={r} who={<> · {r.shop}</>} /><ReturnBadge status={r.status} /></div>
            <Photos ids={(r.photos as string[]) ?? []} /><Link href={`/account/returns/${r.id}`} className="text-sm font-semibold underline">Open this return</Link></Card></li>))}</ul>)}
    </div>
  );
}
