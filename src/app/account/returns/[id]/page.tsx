import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";
import { customerReturns } from "@/modules/returns/pg";
import { Card, PageHeader, btn, inputCls } from "@/components/ui";
import { Flash } from "@/components/flash";
import { Photos, ReturnBadge, ReturnSummary, when } from "@/components/returns/parts";
import { cancelReturnAction, shipReturnAction } from "../actions";

export const metadata = { title: "Return" };
export default async function ReturnDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams; const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=/account/returns/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [r] = await customerReturns(pool, a.claims, id);
  if (!r) notFound();   // someone else's return looks exactly like one that does not exist
  const events = (await withUser(pool, a.claims, (c) => c.query("select status::text as status, note, at from return_events where return_id = $1::uuid order by id", [id]))).rows as { status: string; note: string | null; at: string }[];
  return (
    <div className="space-y-6">
      <PageHeader title={`Return ${id.slice(0, 8)}`} sub={`${r.shop}`} action={<ReturnBadge status={r.status} />} />
      <Flash sp={sp} />
      <Card className="space-y-3 p-5"><ReturnSummary r={r} /><Photos ids={(r.photos as string[]) ?? []} /></Card>
      {r.status === "approved" && (
        <Card className="space-y-3 p-5"><h2 className="font-display text-xl">Send it back</h2><p className="text-sm text-muted">Pack the items, post them to the seller, then tell us how you sent them.</p>
          <form action={shipReturnAction} className="flex flex-wrap items-end gap-3"><input type="hidden" name="id" value={id} />
            <label className="text-sm"><span className="mb-1 block font-semibold">Courier</span><input name="carrier" required maxLength={40} className={`${inputCls} w-48`} placeholder="India Post, DTDC…" /></label>
            <label className="text-sm"><span className="mb-1 block font-semibold">Tracking number</span><input name="tracking" required maxLength={60} className={`${inputCls} w-56`} /></label>
            <button className={btn("primary", "sm")}>I sent it</button></form></Card>)}
      {(r.status === "requested" || r.status === "approved") && <form action={cancelReturnAction}><input type="hidden" name="id" value={id} /><button className={btn("outline", "sm")}>Cancel this return</button></form>}
      <Card className="p-5"><h2 className="mb-3 font-display text-xl">History</h2>
        <ol className="space-y-1.5 text-sm text-muted" aria-label="Return history">{events.map((e, n) => <li key={n} className="flex gap-3"><span className="w-36 shrink-0 tabular-nums">{when(e.at)}</span><span><span className="capitalize text-fg">{e.status.replace("_", " ")}</span>{e.note ? ` · ${e.note}` : ""}</span></li>)}</ol></Card>
      <Link href="/account/returns" className="text-sm font-semibold underline">All my returns</Link>
    </div>
  );
}
