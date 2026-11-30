import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { invitationPreview } from "@/modules/shopops/pg";
import { Card, PageHeader, btn } from "@/components/ui";
import { Flash } from "@/components/flash";
import { acceptInviteAction } from "./actions";

export const metadata = { title: "Join a shop team" };
export default async function AcceptInvite({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams; const token = (sp.token ?? "").slice(0, 80);
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) redirect(`/login?next=${encodeURIComponent(`/team/accept?token=${token}`)}`);
  const r = await invitationPreview(pool, a.claims, token);
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <PageHeader title="Join a shop team" />
      <Flash sp={sp} />
      {!r.ok ? <Card className="p-5 text-sm">That invitation link is not valid. Ask the shop owner for a new one.</Card> : (
        <Card className="space-y-4 p-5 text-sm">
          <p>You were invited to join <span className="font-semibold">{r.value.shop}</span> as <span className="font-semibold">{r.value.role}</span>.</p>
          {r.value.status !== "pending" ? <p role="alert" className="text-bad">{r.value.status === "expired" ? "This invitation has expired. Ask the owner to send a new one." : r.value.status === "accepted" ? "This invitation has already been used." : "This invitation was cancelled by the shop owner."}</p>
            : r.value.already_member ? <p>You are already on this team. <Link href="/seller" className="font-semibold underline">Open the Seller Portal</Link>.</p>
            : !r.value.email_matches ? <p role="alert" className="text-bad">This invitation was sent to a different e-mail address than the one you are signed in with ({a.user.email}). Sign out and sign in with the invited address.</p>
            : !r.value.verified ? <p role="alert" className="text-bad">Confirm your e-mail address first (check your inbox), then open this link again.</p>
            : <form action={acceptInviteAction}><input type="hidden" name="token" value={token} /><button className={btn("primary")}>Accept and join the team</button></form>}
        </Card>)}
    </div>
  );
}
