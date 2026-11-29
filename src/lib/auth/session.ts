/** The real signed-in user (Supabase mode). Everything here comes from a verified token and the database, never from a cookie the user can edit. */
import { cache } from "react";
import { authMode, type AuthMode } from "./config";
import { createClient } from "@/lib/supabase/server";
import { getPool } from "@/lib/pg";
import { withUser, type UserClaims } from "@/lib/db-user";

export interface AuthUser { id: string; email: string | null; role: "customer" | "seller" | "admin"; vendorIds: string[]; displayName: string | null }
export interface Auth { mode: AuthMode; user: AuthUser | null; claims: UserClaims | null; suspended: boolean }

export const getAuth = cache(async (): Promise<Auth> => {
  const mode = authMode();
  const none: Auth = { mode, user: null, claims: null, suspended: false };
  const pool = getPool();
  if (mode !== "supabase" || !pool) return none;
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const raw = data?.claims;
  if (!raw?.sub) return none;
  const claims = raw as unknown as UserClaims;
  const { profile, vendorIds } = await withUser(pool, claims, async (c) => ({
    profile: (await c.query("select status, full_name from profiles where id = auth.uid()")).rows[0] as { status: string; full_name: string | null } | undefined,
    vendorIds: (await c.query("select * from my_vendor_ids()")).rows.map((r) => r.my_vendor_ids as string),
  }));
  if (!profile || profile.status === "suspended") return { ...none, claims, suspended: !!profile };
  const admin = claims.app_metadata?.role === "admin"; // app_metadata is set only by the server; user_metadata is never consulted
  return { mode, claims, suspended: false, user: { id: claims.sub, email: (claims.email as string | undefined) ?? null, role: admin ? "admin" : vendorIds.length ? "seller" : "customer", vendorIds, displayName: profile.full_name } };
});
