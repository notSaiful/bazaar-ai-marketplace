"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getShopCtx } from "@/lib/seller-shop";
import { reelAction, saveReel } from "@/modules/reels/pg";

function back(kind: "msg" | "err", text: string, to = "/seller/reels"): never { redirect(`${to}${to.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(text)}`); }

export interface SaveState { error?: string; fields?: Record<string, string> }

/** Create or edit a reel; `intent` is "draft" (just save) or "submit" (save, then send for moderation). The database decides who may do what. */
export async function saveReelAction(_: SaveState, form: FormData): Promise<SaveState> {
  const { pool, claims, shop } = await getShopCtx("/seller/reels");
  const reel = String(form.get("reel") ?? "") || null;
  const data = {
    title: String(form.get("title") ?? ""), caption: String(form.get("caption") ?? ""),
    video_media_id: String(form.get("video") ?? "") || null, poster_media_id: String(form.get("poster") ?? "") || null,
    product_ids: form.getAll("products").map(String), categories: form.getAll("categories").map(String),
  };
  const saved = await saveReel(pool, claims, shop.id, reel, data);
  if (!saved.ok) return { error: saved.error, fields: saved.fields };
  revalidatePath("/seller/reels");
  if (form.get("intent") === "submit") {
    const sub = await reelAction(pool, claims, "submit", saved.value);
    if (!sub.ok) redirect(`/seller/reels/${saved.value}?err=${encodeURIComponent(sub.error)}`);
    back("msg", sub.value === "published" ? "Your reel is live." : "Submitted. A moderator will review it; you will be notified.");
  }
  back("msg", "Draft saved.");
  return {};
}

/** Submit, publish, unpublish or delete from the list. */
export async function reelStateAction(form: FormData) {
  const { pool, claims } = await getShopCtx("/seller/reels");
  const action = String(form.get("action") ?? "") as "submit" | "publish" | "unpublish" | "delete";
  if (!["submit", "publish", "unpublish", "delete"].includes(action)) back("err", "Unknown action.");
  const r = await reelAction(pool, claims, action, String(form.get("reel") ?? ""));
  revalidatePath("/seller/reels");
  if (!r.ok) back("err", r.error);
  back("msg", { submit: r.value === "published" ? "Your reel is live." : "Submitted for review.", publish: "Your reel is live.", unpublish: "Taken off the feed. You can publish it again later.", delete: "Reel deleted." }[action]);
}
