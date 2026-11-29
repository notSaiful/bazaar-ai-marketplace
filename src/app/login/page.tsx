import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { safeNext } from "@/lib/auth/config";
import { signInAction } from "@/app/auth/actions";
import { Card, btn, inputCls } from "@/components/ui";

export const metadata = { title: "Sign in" };
export default async function Login({ searchParams }: { searchParams: Promise<{ err?: string; msg?: string; next?: string }> }) {
  const q = await searchParams; const next = safeNext(q.next, "/");
  const a = await getAuth();
  if (a.mode !== "supabase") redirect("/auth-not-configured");
  if (a.user) redirect(next);
  return (
    <div className="mx-auto max-w-sm space-y-6 pt-6">
      <div><h1 className="text-2xl font-semibold tracking-tight">Sign in</h1><p className="text-sm text-muted">Welcome back to Bazaar.</p></div>
      {q.msg && <p role="status" className="rounded-xl bg-ok/10 px-4 py-3 text-sm text-ok">{q.msg}</p>}
      {q.err && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{q.err}</p>}
      {a.suspended && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">This account has been suspended. Contact support.</p>}
      <Card className="p-5"><form action={signInAction} className="space-y-4">
        <input type="hidden" name="next" value={next} />
        <label className="block text-sm"><span className="mb-1 block text-muted">Email</span><input name="email" type="email" required autoComplete="email" className={inputCls} /></label>
        <label className="block text-sm"><span className="mb-1 block text-muted">Password</span><input name="password" type="password" required autoComplete="current-password" className={inputCls} /></label>
        <button className={btn("primary") + " w-full"}>Sign in</button>
      </form></Card>
      <p className="flex justify-between text-sm text-muted"><Link href="/forgot-password" className="hover:text-fg hover:underline">Forgot your password?</Link><Link href={`/register?next=${encodeURIComponent(next)}`} className="hover:text-fg hover:underline">Create an account</Link></p>
    </div>
  );
}
