import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { getSession } from "@/lib/session";
import { memoryCatalogue } from "./memory";
import { postgresCatalogue } from "./postgres";
import type { Catalogue } from "./port";

/** The catalogue for this request: PostgreSQL as the viewer in real-account mode, the demo store only in demo (or unconfigured) mode. */
export async function getCatalogue(): Promise<Catalogue> {
  if (authMode() !== "supabase") return memoryCatalogue;
  const pool = getPool();
  if (!pool) throw new Error("DATABASE_URL is required when AUTH_MODE=supabase");
  return postgresCatalogue(pool, (await getAuth()).claims);
}

/** May this viewer see a product that is not publicly visible (their own draft, or anything as an admin)? Identity from the verified token, never a demo cookie. */
export async function viewerOwns(sellerId: string): Promise<boolean> {
  if (authMode() === "supabase") { const a = await getAuth(); return !!a.user && (a.user.role === "admin" || a.user.vendorIds.includes(sellerId)); }
  const s = await getSession();
  return s.role === "admin" || (s.role === "seller" && s.sellerId === sellerId);
}
