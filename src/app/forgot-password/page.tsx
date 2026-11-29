import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { forgotPasswordAction } from "@/app/auth/actions";
import { Card, btn, inputCls } from "@/components/ui";

export const metadata = { title: "Reset password" };
export default async function Forgot({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const q = await searchParams;
  if ((await getAuth()).mode !== "supabase") redirect("/auth-not-configured");
  return (
    <div className="mx-auto max-w-sm space-y-6 pt-6">
      <div><h1 className="text-2xl font-semibold tracking-tight">Reset your password</h1><p className="text-sm text-muted">We will email you a link to choose a new one.</p></div>
      {q.msg && <p role="status" className="rounded-xl bg-ok/10 px-4 py-3 text-sm text-ok">{q.msg}</p>}
      <Card className="p-5"><form action={forgotPasswordAction} className="space-y-4">
        <label className="block text-sm"><span className="mb-1 block text-muted">Email</span><input name="email" type="email" required autoComplete="email" className={inputCls} /></label>
        <button className={btn("primary") + " w-full"}>Send reset link</button>
      </form></Card>
      <p className="text-sm text-muted"><Link href="/login" className="hover:text-fg hover:underline">Back to sign in</Link></p>
    </div>
  );
}
