import { headers } from "next/headers";
import { authMode } from "@/lib/auth/config";
import { getAuth } from "@/lib/auth/session";
import { getSession } from "@/lib/session";

export type WorkspaceKind = "seller" | "admin";

/**
 * Which shell the current URL uses. The shop shell (header focused on shopping, footer) serves everything public;
 * `/seller/*` is the Seller Portal and `/admin/*` the platform Admin Control Centre, each with its own workspace shell (rail, no shopping chrome).
 * A workspace shell is only shown to someone who may be in that workspace: nobody else is shown its navigation, not even a page that says "no".
 * The segment layouts still enforce access; this only chooses the chrome.
 */
export async function workspaceKind(): Promise<WorkspaceKind | null> {
  const p = (await headers()).get("x-pathname") ?? "";
  const kind: WorkspaceKind | null = /^\/seller(\/|$)/.test(p) ? "seller" : /^\/admin(\/|$)/.test(p) ? "admin" : null;
  if (!kind) return null;
  const mode = authMode();
  if (mode === "demo") return (await getSession()).role === kind ? kind : null;
  if (mode === "supabase") {
    const u = (await getAuth()).user;
    if (!u) return null;
    return kind === "admin" && u.role !== "admin" ? null : kind;
  }
  return null;
}
