import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PartyPopper } from "lucide-react";
import { buyerGroupView } from "@/lib/buyer-views";
import { getSession } from "@/lib/session";
import { formatINR } from "@/lib/money";
import { fmtDate, fmtDateTime, t } from "@/lib/i18n";
import { shortDate, shortId } from "@/lib/utils";
import { OrderProgress, PageHeader, StatusPill, Ticket } from "@/components/ui";
import { OrderPoller } from "@/components/order-poller";
import { CheckoutSteps } from "@/components/checkout";
import type { OrderStatus } from "@/lib/types";

const STEPS: OrderStatus[] = ["placed", "accepted", "packed", "shipped", "delivered"];
export async function generateMetadata(): Promise<Metadata> {
  return { title: t("checkout.order.meta", (await getSession()).lang) };
}

export default async function OrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ paid?: string }> }) {
  const { id } = await params;
  const { paid } = await searchParams;
  const session = await getSession();
  const { lang } = session;
  const hi = lang === "hi";
  // Buyer view: whitelist DTO, only the owner (or an admin) can open it. No seller commission/payout ever reaches this page.
  const g = buyerGroupView(id, { customerId: session.customerId, role: session.role });
  if (!g) notFound();
  const orders = g.orders;
  /** Status words: English keeps the raw status text; Hindi uses the shared status dictionary. */
  const statusText = (x: string) => (hi ? t(x === "expired" ? "checkout.order.status.expired" : `status.${x}`, lang) : x.replace("_", " "));
  return (
    <div className="space-y-8">
      <OrderPoller />
      {paid && <CheckoutSteps current={3} />}
      {paid && (
        <div className="pop field-sun relative overflow-hidden rounded-xl border-2 border-ink p-5 sm:p-6"><div className="flex items-center gap-4"><span className="grid size-14 shrink-0 place-items-center rounded-full bg-ink text-sun"><PartyPopper className="size-7" /></span><div><div className="font-display text-2xl leading-tight sm:text-3xl">{t("checkout.order.paid", lang, { amount: formatINR(g.total) })}</div><div className="mt-1 text-sm font-semibold">{t(orders.length > 1 ? "checkout.order.perSeller.many" : "checkout.order.perSeller.one", lang, { n: orders.length })}</div></div></div></div>
      )}
      <PageHeader title={t("checkout.orders.orderNo", lang, { id: shortId(g.id) })} sub={`${hi ? fmtDate(g.createdAt, lang) : shortDate(g.createdAt)} · ${g.address}, ${g.city} ${g.pincode}`} />
      {g.status !== "paid" && <p className="rounded-xl bg-warn/15 p-3 text-sm text-warn">{t("checkout.order.groupStatus", lang, { status: statusText(g.status) })}</p>}
      <p className="text-sm font-semibold"><Link href="/orders" className="text-accent underline-offset-4 hover:underline">{t("checkout.order.viewAll", lang)}</Link></p>
      <div className="grid gap-4 lg:grid-cols-2">
        {orders.map((o) => {
          const idx = STEPS.indexOf(o.status);
          return (
            <Ticket key={o.id} maker={o.sellerName} title={o.sellerName} sub={t("checkout.order.fromCity", lang, { city: o.sellerCity })} right={<StatusPill status={o.status} lang={lang} />}>
              <ul className="space-y-1.5 text-sm">{o.items.map((i) => <li key={i.productId} className="flex justify-between"><span>{i.qty}× <Link href={`/product/${i.productId}`} className="hover:underline">{(hi && i.titleHi) || i.title}</Link></span><span className="tabular-nums">{formatINR(i.lineTotal)}</span></li>)}</ul>
              {["refunded", "cancelled"].includes(o.status) ? (
                <p className="text-sm text-bad">{o.tracking[o.tracking.length - 1]?.note}</p>
              ) : (
                <OrderProgress label={t("checkout.order.progress", lang)} current={idx} steps={STEPS.map((st) => ({ key: st, label: t(`status.${st}`, lang) }))} />
              )}
              <details className="text-xs text-muted"><summary className="cursor-pointer">{t("checkout.order.tracking", lang)}</summary><ul className="mt-1 space-y-0.5">{o.tracking.map((ev, i) => <li key={i}>{hi ? fmtDateTime(ev.at, lang) : new Date(ev.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} · {statusText(ev.status)}{ev.note ? ` · ${ev.note}` : ""}</li>)}</ul></details>
              {o.refunded > 0 && <p className="text-sm text-muted">{t("checkout.order.refundedAmt", lang, { amount: formatINR(o.refunded) })}</p>}
            </Ticket>
          );
        })}
      </div>
    </div>
  );
}
