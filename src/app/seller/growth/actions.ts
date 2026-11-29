"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { growthContext } from "@/modules/growth/session";
import * as G from "@/modules/growth/repo";
import { generateCampaign } from "@/modules/growth/generate";
import { envFromProcess } from "@/lib/ai/structured";

async function ctx() {
  const c = await growthContext();
  if (c.status !== "ok") throw new Error("Growth Studio is not available for this session");
  return c;
}
function back(id: string, msg: string, kind: "msg" | "err" = "msg"): never { redirect(`/seller/growth/${id}?${kind}=${encodeURIComponent(msg)}`); }
const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function createCampaignAction(form: FormData) {
  const c = await ctx();
  let id: string;
  try {
    id = await G.createCampaign(c.sql, c.vendorId, {
      name: text(form, "name"), objective: text(form, "objective"), channel: text(form, "channel") || "instagram", audience: text(form, "audience") || undefined,
      budgetPaise: Math.round(Number(text(form, "budget") || 0) * 100), productIds: form.getAll("products").map(String),
    });
  } catch (e) { redirect(`/seller/growth?err=${encodeURIComponent(e instanceof G.GrowthError ? e.message : "Check the form: a name and at least one product are required")}`); }
  redirect(`/seller/growth/${id}?msg=${encodeURIComponent("Campaign created. Generate the strategy next.")}`);
}

export async function generateAction(form: FormData) {
  const c = await ctx(); const id = text(form, "id");
  if ((await G.getCampaign(c.sql, c.vendorId, id)).campaign.generating) back(id, "Already generating. This page refreshes by itself.");
  await G.setGenerationState(c.sql, c.vendorId, id, { status: "generating" });
  const base = envFromProcess(); // a full strategy is long and a local model is slow: it runs in the background with generous limits
  const { sql, vendorId } = c;
  void generateCampaign(sql, vendorId, id, { env: { ...base, limits: { ...base.limits, timeoutMs: Math.max(base.limits.timeoutMs, 240_000), maxOutputTokens: Math.max(base.limits.maxOutputTokens, 3000) } } })
    .then((r) => (r.ok ? undefined : G.setGenerationState(sql, vendorId, id, { status: "failed", error: r.error })))
    .catch((e) => G.setGenerationState(sql, vendorId, id, { status: "failed", error: (e as Error).message }).catch(() => {}));
  revalidatePath(`/seller/growth/${id}`);
  back(id, "Generating in the background. A local model can take a few minutes; this page refreshes by itself.");
}

export async function approveAssetAction(form: FormData) { const c = await ctx(); await G.approveAsset(c.sql, c.vendorId, text(form, "asset")); back(text(form, "id"), "Asset approved"); }
export async function createFunnelAction(form: FormData) { const c = await ctx(); const id = text(form, "id"); try { await G.createFunnel(c.sql, c.vendorId, id); } catch (e) { back(id, (e as Error).message, "err"); } back(id, "Landing page created as a draft"); }
export async function publishFunnelAction(form: FormData) { const c = await ctx(); const id = text(form, "id"); try { await G.publishFunnel(c.sql, c.vendorId, id); } catch (e) { back(id, (e as Error).message, "err"); } back(id, "Landing page published"); }
export async function spendAction(form: FormData) {
  const c = await ctx(); const id = text(form, "id"); const v = text(form, "spend");
  try { await G.setReportedSpend(c.sql, c.vendorId, id, v === "" ? null : Math.round(Number(v) * 100)); } catch (e) { back(id, (e as Error).message, "err"); }
  back(id, "Spend saved. It is shown as seller-reported.");
}
export async function schedulePostAction(form: FormData) {
  const c = await ctx(); const id = text(form, "id"); const when = text(form, "when");
  try { await G.schedulePost(c.sql, c.vendorId, { campaignId: id, platform: text(form, "platform"), caption: text(form, "caption"), scheduledFor: when ? new Date(when).toISOString() : null }); } catch { back(id, "Check the caption and date", "err"); }
  back(id, "Post added to the calendar");
}
export async function markPostedAction(form: FormData) { const c = await ctx(); await G.markPostedManually(c.sql, c.vendorId, text(form, "post"), text(form, "url") || undefined); back(text(form, "id"), "Marked as posted by you"); }
