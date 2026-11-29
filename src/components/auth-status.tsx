import Link from "next/link";
import { getAuth } from "@/lib/auth/session";
import { signOutAction } from "@/app/auth/actions";
import { btn } from "./ui";

/** Header control for real accounts: sign in, or the account name with its areas and a sign-out button. */
export async function AuthStatus() {
  const a = await getAuth();
  if (a.mode !== "supabase") return <span className="hidden text-xs text-warn sm:inline" role="status">Sign-in is not configured</span>;
  if (!a.user) return <Link href="/login" className={btn("outline", "sm")}>Sign in</Link>;
  return (
    <div className="flex items-center gap-2">
      <span className="hidden max-w-40 truncate text-sm text-muted md:inline" title={a.user.email ?? ""}>{a.user.displayName ?? a.user.email}</span>
      {a.user.role === "admin" && <Link href="/admin" className="hidden text-sm hover:underline sm:inline">Admin</Link>}
      {a.user.vendorIds.length > 0 && <Link href="/seller/hub" className="hidden text-sm hover:underline sm:inline">My shop</Link>}
      <Link href="/account/orders" className="hidden text-sm hover:underline sm:inline">Orders</Link>
      <form action={signOutAction}><button className={btn("outline", "sm")}>Sign out</button></form>
    </div>
  );
}
