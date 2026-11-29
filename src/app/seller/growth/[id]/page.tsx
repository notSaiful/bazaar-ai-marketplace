import Link from "next/link";
import { notFound } from "next/navigation";
import { growthContext } from "@/modules/growth/session";
import { campaignReport, getCampaign, GrowthError } from "@/modules/growth/repo";
import { askMarketingCopilot } from "@/modules/growth/copilot";
import type { Strategy } from "@/modules/growth/schemas";
import { approveAssetAction, createFunnelAction, generateAction, markPostedAction, publishFunnelAction, schedulePostAction, spendAction } from "../actions";
import { Badge, Card, EmptyState, PageHeader, Stat, btn, inputCls } from "@/components/ui";
import { AutoRefresh } from "./auto-refresh";
import { formatINR } from "@/lib/money";

type Scene = { seconds: number; visual: string; voiceover: string };
/** Readable creative drafts instead of raw JSON. */
function AssetBody({ kind, body }: { kind: string; body: unknown }) {
  const b = (body ?? {}) as { text?: string; tags?: string[]; scenes?: Scene[]; totalSeconds?: number; note?: string };
  if (b.text) return <p className="mt-2 text-muted">{b.text}</p>;
  if (b.tags) return <p className="mt-2 flex flex-wrap gap-1.5">{b.tags.map((t) => <span key={t} className="rounded-full bg-surface2 px-2.5 py-0.5 text-xs text-muted">{t}</span>)}</p>;
  if (b.scenes) return (
    <div className="mt-2 space-y-2 text-muted">
      <ol className="space-y-1.5">{b.scenes.map((sc, i) => <li key={i} className="grid grid-cols-[3rem_1fr] gap-2"><span className="tabular-nums text-xs">{sc.seconds}s</span><span><span className="text-fg">{sc.visual}</span><br />“{sc.voiceover}”</span></li>)}</ol>
      {kind === "reel_storyboard" && <p className="text-xs">Total {b.totalSeconds}s. {b.note}</p>}
    </div>);
  return <pre className="mt-2 whitespace-pre-wrap font-sans text-muted">{JSON.stringify(body, null, 1).slice(0, 700)}</pre>;
}
const pct = (n: number | null) => (n === null ? "not enough data" : `${(n * 100).toFixed(1)}%`);

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; err?: string; ask?: string }> }) {
  const { id } = await params;
  const { msg, err, ask } = await searchParams;
  const c = await growthContext();
  if (c.status !== "ok") return <EmptyState emoji="🗄️" title="Growth Studio is not available" hint="Open /seller/growth for details." />;
  let data: Awaited<ReturnType<typeof getCampaign>>;
  try { data = await getCampaign(c.sql, c.vendorId, id); } catch (e) { if (e instanceof GrowthError) notFound(); throw e; }
  const { campaign, products, assets, funnel, posts } = data;
  const report = await campaignReport(c.sql, c.vendorId, id);
  const answer = ask ? await askMarketingCopilot(c.sql, c.vendorId, ask) : null;
  const s = campaign.strategy as Partial<Strategy>;
  const hasStrategy = !!s.positioning;
  const meta = campaign.ai_meta as { mocked?: boolean; provider?: string; model?: string; promptVersion?: number; status?: string; error?: string; at?: string };
  const generating = campaign.generating === true; // computed in SQL (now()), not during render
  const m = report.measured;

  return (
    <div className="space-y-8">
      <p className="text-sm"><Link href="/seller/growth" className="text-accent hover:underline">← All campaigns</Link></p>
      <PageHeader title={campaign.name} sub={`${campaign.objective} · ${campaign.channel} · ${products.length} product${products.length === 1 ? "" : "s"}`} action={<Badge tone={campaign.status === "active" ? "ok" : "neutral"}>{campaign.status}</Badge>} />
      {msg && <p role="status" className="rounded-xl bg-ok/10 px-4 py-3 text-sm text-ok">{msg}</p>}
      {err && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{err}</p>}

      <Card className="space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-base font-semibold">1. Strategy</h2>
          <form action={generateAction}><input type="hidden" name="id" value={id} /><button disabled={generating} className={btn(hasStrategy ? "secondary" : "primary")}>{generating ? "Generating…" : hasStrategy ? "Regenerate" : "Generate strategy"}</button></form></div>
        {generating && <><AutoRefresh /><p role="status" className="rounded-lg bg-surface2 px-3 py-2 text-sm">Generating your strategy. A local AI model can take a few minutes; this page checks again every few seconds.</p></>}
        {meta.status === "failed" && !generating && <p role="alert" className="rounded-lg bg-bad/10 px-3 py-2 text-sm text-bad">The last attempt failed: {meta.error}. Nothing was changed. You can try again.</p>}
        {!hasStrategy ? <p className="text-sm text-muted">Built from your products, prices, stock and last 30 days of sales. It uses the local AI model when it is running; otherwise you get a clearly labelled sample.</p> : (
          <div className="space-y-4 text-sm">
            <p className="rounded-lg bg-surface2 px-3 py-2 text-xs text-muted">{meta.mocked ? "Sample strategy: no AI model was available, so this was assembled from your product data. " : `Drafted by ${meta.provider} (${meta.model}), prompt v${meta.promptVersion}. `}Everything below is a hypothesis to review, not a result.</p>
            <div><div className="font-medium">Positioning</div><p className="text-muted">{s.positioning}</p></div>
            <div><div className="font-medium">Audience hypotheses</div><ul className="list-disc pl-5 text-muted">{s.audienceHypotheses?.map((a, i) => <li key={i}><b className="text-fg">{a.segment}</b>: {a.why}</li>)}</ul></div>
            <div><div className="font-medium">Angles</div><ul className="list-disc pl-5 text-muted">{s.angles?.map((a, i) => <li key={i}><b className="text-fg">{a.name}</b>: {a.hook}</li>)}</ul></div>
            <div><div className="font-medium">Calls to action</div><p className="text-muted">{s.callsToAction?.join(" · ")}</p></div>
            <div><div className="font-medium">Content calendar idea</div><ul className="list-disc pl-5 text-muted">{s.calendar?.map((x, i) => <li key={i}>Day {x.day} · {x.platform}: {x.idea}</li>)}</ul></div>
            <div><div className="font-medium">Watch</div><p className="text-muted">{s.metricsToWatch?.join(" · ")}</p></div>
            <p className="text-muted">{s.budgetNote}</p>
          </div>)}
      </Card>

      {hasStrategy && <Card className="space-y-4 p-6">
        <h2 className="text-base font-semibold">2. Creative drafts</h2>
        <ul className="space-y-3">{assets.map((a) => (
          <li key={a.id} className="rounded-xl border border-line p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><div className="font-medium">{a.title} <span className="font-normal text-muted">· {a.kind.replace("_", " ")}</span></div>
              <div className="flex items-center gap-2"><Badge tone={a.status === "approved" ? "ok" : "neutral"}>{a.status}</Badge>
                {a.status === "draft" && <form action={approveAssetAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="asset" value={a.id} /><button className={btn("outline", "sm")}>Approve</button></form>}</div></div>
            <AssetBody kind={a.kind} body={a.body} />
            {a.warnings.length > 0 && <ul className="mt-2 space-y-1 rounded-lg bg-warn/10 px-3 py-2 text-xs text-warn">{a.warnings.map((w, i) => <li key={i}>⚠ {w}. Edit before using.</li>)}</ul>}
          </li>))}</ul>
        <p className="text-xs text-muted">A storyboard is a plan to film or hand to a video tool; the marketplace does not produce finished videos yet. Video generation providers are not connected.</p>
      </Card>}

      {hasStrategy && <Card className="space-y-3 p-6">
        <h2 className="text-base font-semibold">3. Landing page</h2>
        {!funnel ? <form action={createFunnelAction}><input type="hidden" name="id" value={id} /><button className={btn("primary")}>Create landing page</button></form> : (
          <div className="flex flex-wrap items-center gap-3 text-sm"><Badge tone={funnel.status === "published" ? "ok" : "neutral"}>{funnel.status}</Badge>
            {funnel.status === "published" ? <Link href={`/c/${funnel.slug}`} className="text-accent hover:underline" target="_blank">/c/{funnel.slug}</Link> : <form action={publishFunnelAction}><input type="hidden" name="id" value={id} /><button className={btn("primary")}>Publish</button></form>}
            <span className="text-muted">Buyers pay through the marketplace checkout. Visits, add-to-cart and paid orders are recorded for this page only.</span></div>)}
      </Card>}

      <Card className="space-y-4 p-6">
        <h2 className="text-base font-semibold">4. Results</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Visitors" value={m.visitors} /><Stat label="Add to cart" value={m.add_to_cart} /><Stat label="Paid orders" value={m.orders} /><Stat label="Net revenue" value={formatINR(m.net_revenue_paise)} hint={m.refunded_paise ? `${formatINR(m.refunded_paise)} refunded` : undefined} />
        </div>
        <p className="text-sm text-muted">Visitor to order: {pct(m.visitor_to_order_rate)}{m.average_order_value_paise ? ` · average order ${formatINR(m.average_order_value_paise)}` : ""}{m.visitors > 0 && m.visitors < 30 ? ` · only ${m.visitors} visitor${m.visitors === 1 ? "" : "s"} so far: treat rates as a rough hint` : ""}.</p>
        <p className="text-xs text-muted"><b>Measured:</b> {report.basis} <b>Not available:</b> {report.unavailable.join(", ").replaceAll("_", " ")} (no ad platform is connected).</p>
        <form action={spendAction} className="flex flex-wrap items-end gap-3 text-sm">
          <input type="hidden" name="id" value={id} />
          <label><span className="mb-1 block text-muted">Ad spend you paid (₹, seller-reported)</span><input name="spend" type="number" min="0" step="1" defaultValue={campaign.reported_spend_paise === null ? "" : Number(campaign.reported_spend_paise) / 100} className={inputCls} /></label>
          <button className={btn("secondary")}>Save</button>
          <span className="text-muted">{report.seller_reported.roas !== null ? `Return on spend ${report.seller_reported.roas} (uses your number)` : "Return on spend is shown once you enter spend."}</span>
        </form>
      </Card>

      <Card className="space-y-4 p-6">
        <h2 className="text-base font-semibold">5. Posting calendar (assisted)</h2>
        <p className="text-xs text-muted">No social account is connected, so the marketplace cannot post for you. Copy the caption, post it yourself, then mark it done. It will never say &ldquo;published&rdquo; on your behalf.</p>
        {posts.length > 0 && <ul className="space-y-2 text-sm">{posts.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3"><div><div className="font-medium">{p.platform} · {p.scheduled_for ? new Date(p.scheduled_for).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "unscheduled"}</div><div className="text-muted">{p.caption}</div></div>
            {p.status === "published_manually" ? <Badge tone="ok">posted by you</Badge> : <form action={markPostedAction} className="flex items-center gap-2"><input type="hidden" name="id" value={id} /><input type="hidden" name="post" value={p.id} /><input name="url" placeholder="Post link (optional)" className={inputCls + " w-48"} /><button className={btn("outline", "sm")}>I posted it</button></form>}</li>))}</ul>}
        <form action={schedulePostAction} className="grid gap-3 text-sm sm:grid-cols-4">
          <input type="hidden" name="id" value={id} />
          <select name="platform" className={inputCls}>{["instagram", "facebook", "youtube", "whatsapp"].map((x) => <option key={x}>{x}</option>)}</select>
          <input name="when" type="datetime-local" className={inputCls} />
          <input name="caption" required minLength={3} placeholder="Caption" className={inputCls + " sm:col-span-2"} />
          <div className="sm:col-span-4"><button className={btn("secondary")}>Add to calendar</button></div>
        </form>
      </Card>

      <Card className="space-y-3 p-6">
        <h2 className="text-base font-semibold">Ask about your marketing</h2>
        <form className="flex gap-2"><input name="ask" defaultValue={ask ?? ""} placeholder="Which campaign earned the most? Why are people not buying?" className={inputCls} /><button className={btn("primary")}>Ask</button></form>
        {answer && <div className="space-y-2 rounded-xl bg-surface2 p-4 text-sm"><p className="whitespace-pre-line">{answer.answer}</p>{answer.uncertainty.length > 0 && <ul className="list-disc pl-5 text-xs text-warn">{answer.uncertainty.map((u, i) => <li key={i}>{u}</li>)}</ul>}<p className="text-xs text-muted">Answered only from your own campaign, order and stock records{answer.tools.length ? ` (${answer.tools.join(", ")})` : ""}. No AI model wrote this.</p></div>}
      </Card>
    </div>
  );
}
