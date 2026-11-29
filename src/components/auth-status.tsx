import Link from "next/link";
import { getAuth } from "@/lib/auth/session";
import { signOutAction } from "@/app/auth/actions";
import { getPool } from "@/lib/pg";
import { withUser } from "@/lib/db-user";
import { btn } from "./ui";

/** Unread notifications for the signed-in user. Never blocks the page: any failure shows no badge. */
async function unreadCount(claims: Parameters<typeof withUser>[1]): Promise<number> {
  try { const pool = getPool(); if (!pool) return 0; return await withUser(pool, claims, async (c) => Number((await c.query("select count(*)::int as n from notifications where read_at is null")).rows[0].n)); } catch { return 0; }
}

/** Header control for real accounts: sign in, or the account name with its areas and a sign-out button. */
export async function AuthStatus() {
  const a = await getAuth();
  if (a.mode !== "supabase") return <span className="hidden text-xs text-warn sm:inline" role="status">Sign-in is not configured</span>;
  if (!a.user) return <Link href="/login" className={btn("outline", "sm")}>Sign in</Link>;
  const unread = a.claims ? await unreadCount(a.claims) : 0;
  return (
    <div className="flex items-center gap-2">
      <span className="hidden max-w-40 truncate text-sm text-muted md:inline" title={a.user.email ?? ""}>{a.user.displayName ?? a.user.email}</span>
      {a.user.role === "admin" && <Link href="/admin" className="hidden text-sm hover:underline sm:inline">Admin</Link>}
      {a.user.vendorIds.length > 0 && <Link href="/seller/hub" className="hidden text-sm hover:underline sm:inline">My shop</Link>}
      <Link href="/account/orders" className="hidden text-sm hover:underline sm:inline">Orders</Link>
      <Link href="/account/notifications" className="relative text-sm hover:underline" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>Alerts{unread > 0 && <span className="ml-1 rounded-full bg-accent px-1.5 text-xs font-medium text-accent-fg tabular-nums">{unread > 99 ? "99+" : unread}</span>}</Link>
      <form action={signOutAction}><button className={btn("outline", "sm")}>Sign out</button></form>
    </div>
  );
}
