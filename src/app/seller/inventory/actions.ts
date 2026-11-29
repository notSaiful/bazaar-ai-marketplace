"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getShopCtx } from "@/lib/seller-shop";
import * as C from "@/modules/seller-catalogue/pg";

const f = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const flash = (to: string, kind: "msg" | "err", text: string): never => redirect(`${to}${to.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(text)}&r=${Date.now().toString(36)}`);
const safeBack = (b: string) => (b.startsWith("/seller/inventory") ? b : "/seller/inventory");

/** Every stock change names a reason and is written to the stock history by the database. */
export async function adjustAction(fd: FormData) {
  const ctx = await getShopCtx("/seller/inventory"); const back = safeBack(f(fd, "back"));
  const qty = f(fd, "qty").trim();
  if (!/^\d+$/.test(qty)) return flash(back, "err", "Enter the quantity as a whole number, such as 12.");
  const r = await C.adjustStock(ctx.pool, ctx.claims, { product: f(fd, "product"), variant: f(fd, "variant") || null, mode: f(fd, "mode"), qty: Number(qty), reason: f(fd, "reason"), note: f(fd, "note") });
  revalidatePath("/seller/inventory"); revalidatePath("/seller/products");
  return r.ok ? flash(back, "msg", `Stock updated: ${r.value} available now.`) : flash(back, "err", r.error);
}

export async function thresholdAction(fd: FormData) {
  const ctx = await getShopCtx("/seller/inventory"); const back = safeBack(f(fd, "back")); const n = f(fd, "threshold").trim();
  if (!/^\d+$/.test(n)) return flash(back, "err", "Enter the alert level as a whole number.");
  const r = await C.setThreshold(ctx.pool, ctx.claims, f(fd, "product"), f(fd, "variant") || null, Number(n));
  revalidatePath("/seller/inventory");
  return r.ok ? flash(back, "msg", `You will be alerted at ${n} or fewer.`) : flash(back, "err", r.error);
}

type PreviewRow = { row: number; sku: string; before: number; after: number };
export interface InvImportState { ok?: boolean; error?: string; message?: string; preview?: PreviewRow[]; errors?: { row: number; sku: string; error: string }[]; changed?: number }
export async function importInventoryAction(_: InvImportState, fd: FormData): Promise<InvImportState> {
  const ctx = await getShopCtx("/seller/inventory"); const file = fd.get("file"); const apply = f(fd, "mode") === "apply";
  if (!(file instanceof File) || !file.size) return { error: "Choose a CSV file first." };
  if (file.size > 1024 * 1024) return { error: "That file is over 1 MB." };
  const parsed = C.parseInventoryCsv(await file.text());
  if (parsed.error) return { error: parsed.error };
  const r = await C.applyInventoryImport(ctx.pool, ctx.claims, ctx.shop.id, parsed.rows, apply);
  if (!r.ok) return { error: r.error };
  const v = r.value;
  if (!v.ok) return { ok: false, errors: v.errors, error: "Fix these rows and upload again. Nothing was changed." };
  if (apply) { revalidatePath("/seller/inventory"); return { ok: true, changed: v.changed, preview: v.preview, message: `Updated stock for ${v.changed} item${v.changed === 1 ? "" : "s"}. Each change is in the stock history as an import.` }; }
  return { ok: true, preview: v.preview };
}
