import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { safeNext } from "@/lib/auth/config";
import { signUpAction } from "@/app/auth/actions";
import { Card, btn, inputCls } from "@/components/ui";

export const metadata = { title: "Create account" };
export default async function Register({ searchParams }: { searchParams: Promise<{ err?: string; next?: string; as?: string }> }) {
  const q = await searchParams;
  const a = await getAuth();
  if (a.mode !== "supabase") redirect("/auth-not-configured");
  const seller = q.as === "seller";
  const next = safeNext(q.next, seller ? "/seller/hub" : "/");
  return (
    <div className="mx-auto max-w-sm space-y-6 pt-6">
      <div><h1 className="text-2xl font-semibold tracking-tight">{seller ? "Open your shop" : "Create your account"}</h1><p className="text-sm text-muted">{seller ? "Create an account, confirm your email, then register your shop for approval." : "Shop from independent sellers across India."}</p></div>
      {q.err && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{q.err}</p>}
      <Card className="p-5"><form action={signUpAction} className="space-y-4">
        <input type="hidden" name="next" value={next} />
        <label className="block text-sm"><span className="mb-1 block text-muted">Your name</span><input name="name" required maxLength={80} autoComplete="name" className={inputCls} /></label>
        <label className="block text-sm"><span className="mb-1 block text-muted">Email</span><input name="email" type="email" required autoComplete="email" className={inputCls} /></label>
        <label className="block text-sm"><span className="mb-1 block text-muted">Password (8 or more characters)</span><input name="password" type="password" required minLength={8} autoComplete="new-password" className={inputCls} /></label>
        <button className={btn("primary") + " w-full"}>Create account</button>
      </form></Card>
      <p className="text-sm text-muted">Already registered? <Link href={`/login?next=${encodeURIComponent(next)}`} className="text-fg hover:underline">Sign in</Link>{!seller && <> · <Link href="/register?as=seller" className="text-fg hover:underline">Sell on Bazaar</Link></>}</p>
    </div>
  );
}
