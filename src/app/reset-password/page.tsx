import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { resetPasswordAction } from "@/app/auth/actions";
import { Card, btn, inputCls } from "@/components/ui";

export const metadata = { title: "Choose a new password" };
export default async function Reset({ searchParams }: { searchParams: Promise<{ err?: string }> }) {
  const q = await searchParams; const a = await getAuth();
  if (a.mode !== "supabase") redirect("/auth-not-configured");
  if (!a.user) return <div className="mx-auto max-w-sm space-y-3 pt-6"><h1 className="text-2xl font-semibold tracking-tight">This link has expired</h1><p className="text-sm text-muted">Reset links work once and for a short time. <Link href="/forgot-password" className="text-fg hover:underline">Request a new one</Link>.</p></div>;
  return (
    <div className="mx-auto max-w-sm space-y-6 pt-6">
      <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
      {q.err && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{q.err}</p>}
      <Card className="p-5"><form action={resetPasswordAction} className="space-y-4">
        <label className="block text-sm"><span className="mb-1 block text-muted">New password (8 or more characters)</span><input name="password" type="password" required minLength={8} autoComplete="new-password" className={inputCls} /></label>
        <button className={btn("primary") + " w-full"}>Update password</button>
      </form></Card>
    </div>
  );
}
