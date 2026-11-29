import Link from "next/link";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { mediaUrl, moderationLog, moderationQueue, moderationRequired, openReports } from "@/modules/reels/pg";
import { Badge, Card, EmptyState, PageHeader, btn, inputCls } from "@/components/ui";
import { Flash } from "@/components/flash";
import { cn } from "@/lib/utils";
import { moderateAction, reportAction, settingAction } from "./actions";

export const metadata = { title: "Reels moderation" };
const TABS = [["pending_review", "To review"], ["published", "Live"], ["removed", "Removed"], ["all", "All"]] as const;
const TONE: Record<string, "neutral" | "ok" | "warn" | "bad" | "accent"> = { pending_review: "warn", approved: "accent", published: "ok", rejected: "bad", removed: "bad", archived: "neutral" };

export default async function AdminReels({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Reels moderation" /><p className="rounded-xl border border-line p-5 text-sm text-muted">In the labelled demo, held videos are reviewed from the admin overview. Real moderation with approvals, reasons and an audit trail runs on real accounts.</p><Link href="/admin" className={btn("outline")}>Open the overview</Link></div>;
  const a = await getAuth(); const pool = getPool();
  if (!a.user || a.user.role !== "admin" || !a.claims || !pool) return <EmptyState emoji="🛡️" title="Administrators only" />;
  const tab = (TABS.some(([k]) => k === sp.tab) ? sp.tab : "pending_review") as (typeof TABS)[number][0];
  const [queue, reports, log, required] = await Promise.all([moderationQueue(pool, a.claims, tab), openReports(pool, a.claims), moderationLog(pool, a.claims), moderationRequired(pool)]);
  return (
    <div className="space-y-8">
      <PageHeader title="Reels moderation" sub="Review what sellers submit, handle reports, and see every decision." />
      <Flash sp={sp} />
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <form action={settingAction} className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2 font-semibold"><input type="checkbox" name="required" defaultChecked={required} className="size-4" /> Every reel is reviewed before it can go live</label>
          <button className={btn("outline", "sm")}>Save</button>
        </form>
        <p className="text-xs text-muted">{required ? "Sellers submit, you approve, sellers publish." : "Reviews are off: submitted reels from approved shops go live at once (still logged)."}</p>
      </Card>

      {reports.length > 0 && (
        <section aria-labelledby="rep-h" className="space-y-3">
          <h2 id="rep-h" className="font-display text-2xl">Reports from shoppers ({reports.length})</h2>
          <ul className="space-y-3">{reports.map((r) => (
            <li key={r.id}><Card className="space-y-3 border-2 border-bad p-4">
              <div className="text-sm"><span className="font-semibold">{r.title}</span> <span className="text-muted">· {r.shop} · {new Date(r.created_at).toLocaleDateString("en-IN", { dateStyle: "medium" })}</span></div>
              <p className="text-sm">“{r.reason}”</p>
              <form action={reportAction} className="flex flex-wrap items-center gap-2"><input type="hidden" name="report" value={r.id} /><input name="note" aria-label="Note or reason" placeholder="Reason (required to remove)" className={cn(inputCls, "w-64")} />
                <button name="act" value="dismiss" className={btn("outline", "sm")}>Dismiss</button><button name="act" value="remove" className={btn("danger", "sm")}>Remove the reel</button></form>
            </Card></li>))}</ul>
        </section>)}

      <nav aria-label="Reel status" className="flex flex-wrap gap-2">{TABS.map(([k, l]) => <Link key={k} href={`/admin/reels?tab=${k}`} aria-current={tab === k ? "page" : undefined} className={cn("rounded-full border-2 px-4 py-1.5 text-sm font-semibold transition", tab === k ? "border-ink bg-sun text-sun-fg" : "border-line text-muted hover:text-fg")}>{l}</Link>)}</nav>
      {!queue.length ? <EmptyState emoji="🎬" title={tab === "pending_review" ? "Nothing waiting for review" : "No reels here"} hint="Submitted reels appear here with their video, shop and tagged products." /> : (
        <ul className="grid gap-4 xl:grid-cols-2">{queue.map((r) => (
          <li key={r.id} className="flex gap-4 rounded-xl border-2 border-ink bg-surface p-4">
            <div className="h-56 w-[126px] shrink-0 overflow-hidden rounded-lg bg-ink">{r.video_media_id ? <video src={mediaUrl(r.video_media_id)} poster={r.poster_media_id ? mediaUrl(r.poster_media_id) : undefined} controls preload="metadata" playsInline className="size-full object-cover" aria-label={`Video: ${r.title}`} /> : null}</div>
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2"><h3 className="font-display text-xl leading-tight">{r.title}</h3><Badge tone={TONE[r.status] ?? "neutral"}>{r.status.replace("_", " ")}</Badge>{r.open_reports > 0 && <Badge tone="bad">{r.open_reports} report{r.open_reports === 1 ? "" : "s"}</Badge>}</div>
              <p className="text-sm text-muted">{r.shop}{r.shop_status !== "active" ? ` (shop ${r.shop_status})` : ""} · {r.duration_sec ?? "?"}s · {new Date(r.created_at).toLocaleDateString("en-IN", { dateStyle: "medium" })}</p>
              {r.caption && <p className="text-sm">{r.caption}</p>}
              <p className="text-sm">Tagged: {r.products.map((p) => `${p.title}${p.status !== "live" ? ` (${p.status})` : ""}`).join(", ") || "none"}</p>
              {r.review_note && <p className="text-xs text-muted">Last note: {r.review_note}</p>}
              <form action={moderateAction} className="space-y-2 pt-1"><input type="hidden" name="reel" value={r.id} /><input type="hidden" name="tab" value={tab} />
                <input name="reason" aria-label={`Reason for ${r.title}`} placeholder="Reason (required to reject or remove)" className={inputCls} />
                <div className="flex flex-wrap gap-2">
                  {r.status === "pending_review" && <><button name="decision" value="approve" className={btn("primary", "sm")}>Approve</button><button name="decision" value="reject" className={btn("outline", "sm")}>Reject</button></>}
                  {["published", "approved", "pending_review", "archived"].includes(r.status) && <button name="decision" value="remove" className={btn("danger", "sm")}>Remove</button>}
                  {r.status === "removed" && <button name="decision" value="restore" className={btn("outline", "sm")}>Restore to review</button>}
                </div></form>
            </div>
          </li>))}</ul>)}

      <section aria-labelledby="log-h" className="space-y-2">
        <h2 id="log-h" className="font-display text-2xl">Recent decisions</h2>
        {!log.length ? <p className="text-sm text-muted">No decisions yet.</p> : <ul className="divide-y divide-line rounded-xl border border-line bg-surface text-sm">{log.map((l, i) => <li key={i} className="flex flex-wrap gap-x-3 px-4 py-2"><span className="text-muted tabular-nums">{new Date(l.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span><span className="font-semibold">{l.action.replace(/_/g, " ")}</span><span>{l.title ?? "a deleted reel"}{l.shop ? ` · ${l.shop}` : ""}</span>{l.reason && <span className="text-muted">“{l.reason}”</span>}</li>)}</ul>}
      </section>
    </div>
  );
}
