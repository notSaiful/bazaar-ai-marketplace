"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getShopCtx } from "@/lib/seller-shop";
import { saveSettings } from "@/modules/shopops/pg";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
export interface SettingsState { error?: string; fields?: Record<string, string> }
export async function saveSettingsAction(_: SettingsState, form: FormData): Promise<SettingsState> {
  const ctx = await getShopCtx("/seller/settings");
  const r = await saveSettings(ctx.pool, ctx.claims, ctx.shop.id, { name: str(form, "name"), tagline: str(form, "tagline"), city: str(form, "city"), description: str(form, "description"), support_email: str(form, "support_email"), support_phone: str(form, "support_phone"), handling_days: str(form, "handling_days"), return_note: str(form, "return_note") });
  if (!r.ok) return { error: r.error, fields: r.fields };
  revalidatePath("/seller/settings"); redirect("/seller/settings?msg=" + encodeURIComponent("Settings saved."));
}
