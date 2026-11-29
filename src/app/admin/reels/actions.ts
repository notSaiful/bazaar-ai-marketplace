"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { moderate, resolveReport, setModeration } from "@/modules/reels/pg";

function back(kind: "msg" | "err", text: string, q = ""): never { redirect(`/admin/reels?${q ? q + "&" : ""}${kind}=${encodeURIComponent(text)}`); }
async function admin() {
  const a = await getAuth(); const pool = getPool();
  if (!a.user || a.user.role !== "admin" || !a.claims || !pool) redirect("/admin");
  return { pool, claims: a.claims };
}

/** Approve, reject, remove or restore a reel. The database re-checks that the caller is an administrator and writes the decision to the audit trail. */
export async function moderateAction(form: FormData) {
  const { pool, claims } = await admin();
  const decision = String(form.get("decision") ?? "") as "approve" | "reject" | "remove" | "restore";
  const r = await moderate(pool, claims, String(form.get("reel") ?? ""), decision, String(form.get("reason") ?? "").trim() || null);
  revalidatePath("/admin/reels");
  const tab = `tab=${String(form.get("tab") ?? "pending_review")}`;
  if (!r.ok) back("err", r.error, tab);
  back("msg", { approve: "Approved. The seller can now publish it.", reject: "Rejected. The seller has been told why.", remove: "Removed from the feed. The seller has been told why.", restore: "Restored to review." }[decision] ?? "Done.", tab);
}

export async function reportAction(form: FormData) {
  const { pool, claims } = await admin();
  const act = String(form.get("act") ?? "") as "dismiss" | "remove";
  const r = await resolveReport(pool, claims, String(form.get("report") ?? ""), act, String(form.get("note") ?? "").trim() || null);
  revalidatePath("/admin/reels");
  if (!r.ok) back("err", r.error);
  back("msg", act === "remove" ? "Reel removed and the report closed." : "Report dismissed.");
}

export async function settingAction(form: FormData) {
  const { pool, claims } = await admin();
  const r = await setModeration(pool, claims, form.get("required") === "on");
  revalidatePath("/admin/reels");
  if (!r.ok) back("err", r.error);
  back("msg", "Setting saved.");
}
