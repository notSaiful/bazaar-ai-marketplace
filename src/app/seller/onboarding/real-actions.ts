"use server";
import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";

const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "shop";

/** Registers a shop for the signed-in user. It starts pending; only an administrator can approve it (enforced by the database). */
export async function registerShopAction(form: FormData) {
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect("/login?next=/seller/onboarding");
  const name = String(form.get("name") ?? "").trim(), city = String(form.get("city") ?? "").trim();
  if (name.length < 2 || name.length > 80) redirect("/seller/onboarding?err=" + encodeURIComponent("Give your shop a name of 2 to 80 characters"));
  for (let i = 0; i < 3; i++) {
    try {
      await withUser(pool, a.claims, (c) => c.query("insert into vendors (owner_id, name, slug, city) values (auth.uid(), $1, $2, $3)", [name, `${slugify(name)}-${randomBytes(2).toString("hex")}`, city || null]));
      break;
    } catch (e) { if (i === 2 || !/unique|duplicate/i.test((e as Error).message)) redirect("/seller/onboarding?err=" + encodeURIComponent("We could not register the shop. Try a different name.")); }
  }
  revalidatePath("/seller");
  redirect("/seller?msg=" + encodeURIComponent("Shop registered. It is pending approval by the marketplace team."));
}
