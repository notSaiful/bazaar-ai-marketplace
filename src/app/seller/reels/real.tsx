import Link from "next/link";
import { getShopCtx } from "@/lib/seller-shop";
import { mediaUrl, sellerReels, type SellerReel } from "@/modules/reels/pg";
import { Flash } from "@/components/flash";
import { Badge, EmptyState, PageHeader, btn } from "@/components/ui";
import { ConfirmButton } from "@/components/seller/confirm-submit";
import { reelStateAction } from "./actions";

const STATUS: Record<string, { label: string; tone: "neutral" | "ok" | "warn" | "bad" | "accent"; help: string }> = {
  draft: { label: "Draft", tone: "neutral", help: "Only you can see this. Submit it when it is ready." },
  pending_review: { label: "In review", tone: "warn", help: "A moderator is checking it. You will be notified." },
  approved: { label: "Approved", tone: "accent", help: "Approved. It is not live until you publish it." },
  published: { label: "Live", tone: "ok", help: "Shoppers can see this in Reels." },
  rejected: { label: "Not approved", tone: "bad", help: "See the reason below, edit, and submit again." },
  archived: { label: "Unpublished", tone: "neutral", help: "Off the feed. You can publish it again if it is approved." },
  removed: { label: "Removed", tone: "bad", help: "A moderator removed it. Contact support to appeal." },
};
const when = (d: string) => new Date(d).toLocaleDateString("en-IN", { dateStyle: "medium" });

function Act({ reel, action, label, tone = "outline", confirm }: { reel: string; action: string; label: string; tone?: "primary" | "outline" | "danger"; confirm?: string }) {
  return <form action={reelStateAction}><input type="hidden" name="reel" value={reel} /><input type="hidden" name="action" value={action} />{confirm ? <ConfirmButton message={confirm} className={btn(tone, "sm")}>{label}</ConfirmButton> : <button className={btn(tone, "sm")}>{label}</button>}</form>;
}

// eslint-disable-next-line @next/next/no-img-element
const Cover = ({ src }: { src: string }) => <img src={src} alt="" loading="lazy" className="size-full object-cover" />;

function Card({ r, canEdit }: { r: SellerReel; canEdit: boolean }) {
  const st = STATUS[r.status] ?? STATUS.draft;
  return (
    <li className="flex flex-col gap-4 rounded-xl border-2 border-ink bg-surface p-4 sm:flex-row">
      <div className="relative h-44 w-[99px] shrink-0 overflow-hidden rounded-lg bg-ink">
        {r.poster_media_id ? <Cover src={mediaUrl(r.poster_media_id)} /> : r.video_media_id ? <video src={mediaUrl(r.video_media_id)} muted preload="metadata" className="size-full object-cover" aria-label={`Preview of ${r.title}`} /> : <span className="grid size-full place-items-center text-xs text-white">No video</span>}
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-2"><h3 className="font-display text-xl leading-tight">{r.title}</h3><Badge tone={st.tone}>{st.label}</Badge></div>
        <p className="text-sm text-muted">{st.help}{r.duration_sec ? ` · ${r.duration_sec}s` : ""} · created {when(r.created_at)}</p>
        {r.review_note && <p className="rounded-lg bg-surface2 px-3 py-2 text-sm"><span className="font-semibold">Moderator note:</span> {r.review_note}</p>}
        <p className="text-sm">{r.products.length ? <>Tagged: {r.products.map((p) => p.title).join(", ")}</> : <span className="text-warn">No product tagged yet.</span>}</p>
        {(r.status === "published" || r.views + r.likes + r.clicks > 0) && (
          <dl className="grid grid-cols-5 gap-2 text-center" aria-label={`Performance of ${r.title}`}>
            {[["Viewers", r.views], ["Product clicks", r.clicks], ["Likes", r.likes], ["Saves", r.saves], ["Shares", r.shares]].map(([k, v]) => <div key={k as string} className="rounded-lg bg-surface2 px-1 py-2"><dd className="font-display text-xl tabular-nums">{v as number}</dd><dt className="text-[11px] text-muted">{k as string}</dt></div>)}
          </dl>)}
        {canEdit && (
          <div className="flex flex-wrap gap-2 pt-1">
            {r.status !== "removed" && <Link href={`/seller/reels/${r.id}`} className={btn("outline", "sm")}>Edit</Link>}
            {(r.status === "draft" || r.status === "rejected") && <Act reel={r.id} action="submit" label="Submit for review" tone="primary" />}
            {(r.status === "approved" || (r.status === "archived" && r.log.some((l) => l.action === "archived"))) && <Act reel={r.id} action="publish" label="Publish" tone="primary" />}
            {(r.status === "published" || r.status === "pending_review" || r.status === "approved") && <Act reel={r.id} action="unpublish" label={r.status === "published" ? "Unpublish" : "Withdraw"} />}
            {["draft", "rejected", "archived"].includes(r.status) && <Act reel={r.id} action="delete" label="Delete" tone="danger" confirm="Delete this reel? This cannot be undone." />}
          </div>)}
        {r.log.length > 0 && <details className="text-xs text-muted"><summary className="cursor-pointer">History</summary><ul className="mt-1 space-y-0.5">{r.log.map((l, i) => <li key={i}>{new Date(l.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} · {l.action.replace(/_/g, " ")}{l.reason ? ` · ${l.reason}` : ""}</li>)}</ul></details>}
      </div>
    </li>
  );
}

/** Reels Studio for a real shop: every number below is a count of real events; nothing is estimated. */
export async function RealReels({ sp }: { sp: Record<string, string> }) {
  const { pool, claims, shop, canEdit } = await getShopCtx("/seller/reels");
  const reels = await sellerReels(pool, claims, shop.id);
  return (
    <div className="space-y-6">
      <PageHeader title="Reels" sub={`${shop.name}. Short product videos shoppers can buy from.`} action={canEdit ? <Link href="/seller/reels/new" className={btn("primary", "lg")}>New reel</Link> : undefined} />
      <Flash sp={sp} />
      {!reels.length ? <EmptyState emoji="🎬" title="No reels yet" hint="Upload a short vertical video, tag your products, and submit it. Once a moderator approves it you can publish it to the Reels feed." action={canEdit ? <Link href="/seller/reels/new" className={btn("primary")}>Create your first reel</Link> : undefined} /> : (
        <ul className="grid gap-4 xl:grid-cols-2">{reels.map((r) => <Card key={r.id} r={r} canEdit={canEdit} />)}</ul>)}
    </div>
  );
}
