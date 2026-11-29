"use server";
import { revalidatePath } from "next/cache";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";

export interface RealReviewState { ok?: string; error?: string; nonce?: number }

/** A real review: only a signed-in customer with a paid order for this product, once, and suspicious text is held for moderation (all enforced by the database function). */
export async function submitRealReviewAction(_prev: RealReviewState, form: FormData): Promise<RealReviewState> {
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) return { error: "Sign in to write a review." };
  const id = String(form.get("productId") ?? ""), stars = Number(form.get("stars")), body = String(form.get("body") ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: "This product is not available for reviews." };
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) return { error: "Choose a rating from 1 to 5 stars." };
  if (body.length < 10) return { error: "Write at least 10 characters about the product." };
  if (body.length > 600) return { error: "Keep the review under 600 characters." };
  try {
    const status = await withUser(pool, a.claims, async (c) => {
      const rid = (await c.query("select submit_review($1::uuid, $2, $3) as id", [id, stars, body])).rows[0].id as string;
      return (await c.query("select status from reviews where id = $1::uuid", [rid])).rows[0]?.status as string;
    });
    revalidatePath(`/product/${id}`);
    return { ok: status === "held" ? "Thanks! Your review is waiting for a quick check by our team before it appears." : "Thanks! Your review is live.", nonce: Date.now() };
  } catch (e) {
    const m = (e as Error).message;
    if (m.includes("purchase_required")) return { error: "Only customers who have bought this product can review it." };
    if (/unique|duplicate/i.test(m)) return { error: "You have already reviewed this product." };
    return { error: "We could not save your review. Please try again." };
  }
}
