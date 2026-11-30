import { authMode } from "@/lib/auth/config";
import { getShopCtx } from "@/lib/seller-shop";
import { teamOverview } from "@/modules/shopops/pg";
import { Badge, Card, PageHeader, btn, inputCls } from "@/components/ui";
import { Flash } from "@/components/flash";
import { InviteForm } from "@/components/shopops/invite-form";
import { when } from "@/components/returns/parts";
import { leaveAction, removeAction, revokeAction, roleAction } from "./actions";

export const metadata = { title: "Team" };
const CAN: [string, boolean, boolean, boolean][] = [
  ["See orders, products, stock and returns", true, true, true], ["Accept, pack and ship orders", true, true, true], ["Edit products and stock", true, true, false], ["Decide on returns and refunds", true, true, false],
  ["Reply to customers (messages, support)", true, true, false], ["See and annotate customers (CRM)", true, true, false], ["Create coupons", true, true, false], ["Change shop settings", true, false, false], ["Invite, change or remove team members", true, false, false],
];
export default async function TeamPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (authMode() !== "supabase") return <div className="space-y-4"><PageHeader title="Team" /><p className="rounded-xl border border-line p-5 text-sm text-muted">Teams run on real accounts (PostgreSQL). The labelled demo has a single seller identity.</p></div>;
  const ctx = await getShopCtx("/seller/team");
  const r = await teamOverview(ctx.pool, ctx.claims, ctx.shop.id);
  if (!r.ok) return <p role="alert" className="text-bad">{r.error}</p>;
  const t = r.value; const owner = t.role === "owner";
  return (
    <div className="space-y-8">
      <PageHeader title="Team" sub={`${ctx.shop.name}. Give people the least access they need. You are the ${t.role}.`} />
      <Flash sp={sp} />
      <section aria-labelledby="members" className="space-y-3"><h2 id="members" className="font-display text-2xl">Members</h2>
        <ul className="space-y-2">{t.members.map((m) => (
          <li key={m.user_id}><Card className="flex flex-wrap items-center justify-between gap-3 p-3"><div><span className="font-semibold">{m.email}</span>{m.you && <span className="text-muted"> (you)</span>} <Badge tone={m.role === "owner" ? "accent" : "neutral"}>{m.role}</Badge><p className="text-xs text-muted">Since {when(m.since)}</p></div>
            {owner && m.role !== "owner" && <div className="flex flex-wrap items-center gap-2">
              <form action={roleAction} className="flex items-center gap-2"><input type="hidden" name="user" value={m.user_id} /><select name="role" aria-label={`Role for ${m.email}`} defaultValue={m.role} className={`${inputCls} w-32`}><option value="staff">Staff</option><option value="manager">Manager</option></select><button className={btn("outline", "sm")}>Change role</button></form>
              <form action={removeAction}><input type="hidden" name="user" value={m.user_id} /><button className={btn("danger", "sm")}>Remove</button></form></div>}
            {m.you && m.role !== "owner" && <form action={leaveAction}><button className={btn("outline", "sm")}>Leave this shop</button></form>}</Card></li>))}</ul></section>
      {owner && (<>
        <section aria-labelledby="invite" className="space-y-3"><h2 id="invite" className="font-display text-2xl">Invite someone</h2><Card className="p-5"><InviteForm /></Card></section>
        <section aria-labelledby="inv" className="space-y-3"><h2 id="inv" className="font-display text-2xl">Invitations</h2>
          {!t.invitations?.length ? <p className="text-sm text-muted">No invitations yet.</p> : <ul className="space-y-2">{t.invitations.map((i) => (
            <li key={i.id}><Card className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"><div><span className="font-semibold">{i.email}</span> <Badge tone="neutral">{i.role}</Badge> <Badge tone={i.status === "pending" ? "warn" : i.status === "accepted" ? "ok" : "bad"}>{i.status}</Badge><p className="text-xs text-muted">Sent {when(i.created_at)}{i.status === "pending" ? ` · expires ${when(i.expires_at)}` : ""}</p></div>
              {i.status === "pending" && <form action={revokeAction}><input type="hidden" name="id" value={i.id} /><button className={btn("outline", "sm")}>Cancel invitation</button></form>}</Card></li>))}</ul>}</section></>)}
      <section aria-labelledby="perm" className="space-y-3"><h2 id="perm" className="font-display text-2xl">What each role can do</h2>
        <Card className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm"><caption className="sr-only">Permissions by role</caption><thead className="border-b border-line bg-surface2/60"><tr><th className="px-4 py-2 text-left text-xs font-semibold text-muted">Action</th><th className="px-4 py-2 text-xs font-semibold text-muted">Owner</th><th className="px-4 py-2 text-xs font-semibold text-muted">Manager</th><th className="px-4 py-2 text-xs font-semibold text-muted">Staff</th></tr></thead>
          <tbody className="divide-y divide-line">{CAN.map(([a, o, m, s]) => <tr key={a}><td className="px-4 py-2">{a}</td>{[o, m, s].map((x, i) => <td key={i} className="px-4 py-2 text-center" aria-label={x ? "Allowed" : "Not allowed"}>{x ? "✓" : "–"}</td>)}</tr>)}</tbody></table></Card>
        <p className="text-xs text-muted">These limits are enforced by the database, not just hidden in the screens.</p></section>
      {owner && !!t.events?.length && <section aria-labelledby="log" className="space-y-2"><h2 id="log" className="font-display text-2xl">Team history</h2>
        <Card className="p-4"><ol className="space-y-1 text-xs text-muted" aria-label="Team history">{t.events.map((e, i) => <li key={i}><span className="tabular-nums">{when(e.at)}</span> · <span className="text-fg">{e.kind.replace(/_/g, " ")}</span>{e.subject ? ` · ${e.subject}` : ""}{e.detail ? ` · ${e.detail}` : ""}</li>)}</ol></Card></section>}
    </div>
  );
}
