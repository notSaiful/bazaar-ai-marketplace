import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { CheckCircle2, Circle } from "lucide-react";
import { fill, type Lang } from "@/lib/i18n-core";
import { ui as DICT } from "@/lib/dict/ui";

const t = (key: string, lang: Lang, vars?: Record<string, string | number>) => fill(DICT[key]?.[lang] ?? DICT[key]?.en ?? key, vars);
import { formatINR, bpsToPct, type Paise } from "@/lib/money";
import type { OrderStatus } from "@/lib/types";

export function btn(variant: "primary" | "secondary" | "ghost" | "danger" | "outline" = "primary", size: "sm" | "md" | "lg" = "md") {
  return cn(
    "inline-flex items-center justify-center gap-2 rounded-full font-semibold transition duration-150 active:scale-[.97] disabled:opacity-50 disabled:pointer-events-none cursor-pointer select-none",
    size === "sm" && "h-8 px-3.5 text-[13px]",
    size === "md" && "h-10 px-4 text-sm",
    size === "lg" && "h-12 px-6 text-[15px]",
    variant === "primary" && "bg-accent text-accent-fg hover:brightness-110",
    variant === "secondary" && "bg-sun text-sun-fg hover:brightness-95",
    variant === "outline" && "border-2 border-ink bg-surface text-fg hover:bg-surface2",
    variant === "ghost" && "text-fg hover:bg-surface2",
    variant === "danger" && "bg-bad text-white hover:brightness-110",
  );
}

export const inputCls = "h-10 w-full rounded-lg border-2 border-line bg-surface px-3 text-sm text-fg placeholder:text-muted focus-visible:border-accent focus-visible:outline-2";

export function Card({ className, children, tabIndex }: { className?: string; children: ReactNode; tabIndex?: number }) {
  return <div tabIndex={tabIndex} className={cn("rounded-xl border border-line bg-surface", className)}>{children}</div>;
}

export function Badge({ children, tone = "neutral", className }: { children: ReactNode; tone?: "neutral" | "ok" | "warn" | "bad" | "accent"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
        tone === "neutral" && "bg-surface2 text-muted",
        tone === "ok" && "bg-ok/15 text-ok",
        tone === "warn" && "bg-warn/15 text-warn",
        tone === "bad" && "bg-bad/15 text-bad",
        tone === "accent" && "bg-accent-soft text-accent",
        className,
      )}
    >
      {children}
    </span>
  );
}

const STATUS_TONE: Record<string, "neutral" | "ok" | "warn" | "bad" | "accent"> = {
  pending_payment: "warn", placed: "accent", accepted: "accent", packed: "accent", shipped: "accent", delivered: "ok", cancelled: "neutral", refunded: "bad",
  active: "ok", pending: "warn", suspended: "bad", live: "ok", draft: "neutral", flagged: "bad", rejected: "bad", archived: "neutral",
};
/** Pass `lang` to show the status in Hindi. */
export function StatusPill({ status, lang = "en" }: { status: OrderStatus | string; lang?: Lang }) {
  return <Badge tone={STATUS_TONE[status] ?? "neutral"}>{DICT[`status.${status}`] ? t(`status.${status}`, lang) : status.replace("_", " ")}</Badge>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton", className)} aria-hidden />;
}

export function EmptyState({ emoji = "🧺", title, hint, action }: { emoji?: string; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-line bg-surface px-6 py-14 text-center">
      <div className="grid size-14 place-items-center rounded-full border border-line bg-surface2 text-2xl" aria-hidden>{emoji}</div>
      <h3 className="font-display text-xl font-medium tracking-tight">{title}</h3>
      {hint && <p className="max-w-sm text-sm text-muted">{hint}</p>}
      {action}
    </div>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "ok" | "warn" | "bad" }) {
  return (
    <div className="relative overflow-hidden rounded-xl border border-line bg-surface px-4 py-3.5 pl-5">
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1.5", tone === "bad" ? "bg-bad" : tone === "warn" ? "bg-sun" : tone === "ok" ? "bg-ok" : "bg-accent")} />
      <div className="text-xs font-semibold text-muted">{label}</div>
      <div className={cn("mt-1.5 font-display text-[32px] leading-none tabular-nums", tone === "warn" && "text-warn", tone === "bad" && "text-bad", tone === "ok" && "text-ok")}>{value}</div>
      {hint && <div className="mt-1.5 text-xs text-muted">{hint}</div>}
    </div>
  );
}

export function PageHeader({ title, sub, action }: { title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="rise flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-3xl font-semibold leading-none tracking-tight sm:text-[40px]">{title}</h1>
        {sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

export function Money({ p, className }: { p: Paise; className?: string }) {
  return <span className={cn("tabular-nums", className)}>{formatINR(p)}</span>;
}

/** The visible commission split shown on every order. Pass `lang` to show it in Hindi. */
export function SplitBreakdown({ gross, commission, payout, bps, refunded, compact, inline, lang = "en" }: { gross: Paise; commission: Paise; payout: Paise; bps?: number; refunded?: Paise; compact?: boolean; inline?: boolean; lang?: Lang }) {
  const pct = gross ? (commission / gross) * 100 : 0;
  if (inline)
    return (
      <p className="text-sm text-muted tabular-nums">
        {t("checkout.split.totalInline", lang, { amount: formatINR(gross) })} · {t("checkout.split.feeInline", lang, { amount: formatINR(commission) })}{bps !== undefined && ` (${bpsToPct(bps)})`} · <span className="font-medium text-fg">{t("checkout.split.sellerGets", lang, { amount: formatINR(payout) })}</span>
        {!!refunded && <span className="text-bad"> · {t("checkout.split.refunded", lang)}</span>}
      </p>
    );
  return (
    <div className={cn("rounded-xl border border-line bg-surface2 p-3 text-sm", compact && "p-2 text-xs")}>
      <div className="mb-2 flex h-2 overflow-hidden rounded-full bg-line" role="img" aria-label={t("checkout.split.aria", lang, { pct: pct.toFixed(0) })}>
        <div className="bg-accent" style={{ width: `${pct}%` }} />
        <div className="bg-ok" style={{ width: `${100 - pct}%` }} />
      </div>
      <dl className="grid grid-cols-3 gap-2">
        <div><dt className="text-muted">{t("checkout.split.orderTotal", lang)}</dt><dd className="font-semibold tabular-nums">{formatINR(gross)}</dd></div>
        <div><dt className="flex items-center gap-1 text-muted"><span className="size-2 rounded-full bg-accent" />{t("checkout.split.fee", lang)}{bps !== undefined && ` (${bpsToPct(bps)})`}</dt><dd className="font-semibold tabular-nums">{formatINR(commission)}</dd></div>
        <div><dt className="flex items-center gap-1 text-muted"><span className="size-2 rounded-full bg-ok" />{t("checkout.split.payout", lang)}</dt><dd className="font-semibold tabular-nums">{formatINR(payout)}</dd></div>
      </dl>
      {!!refunded && <p className="mt-2 text-bad">{t("checkout.split.refundedNote", lang, { amount: formatINR(refunded) })}</p>}
    </div>
  );
}

const PHOTO = /^\/products\/(p_\w+)\.jpg$/;

/**
 * Product image. Seeded photos have 160w/400w/800w WebP copies (npm run photos), served via srcset so a
 * 180px card never downloads the 800px original. `sizes` should describe the rendered width.
 */
export function ProductArt({ src, alt, className, eager, sizes = "(min-width: 1024px) 25vw, (min-width: 768px) 33vw, 50vw" }: { src: string; alt: string; className?: string; eager?: boolean; sizes?: string }) {
  const m = PHOTO.exec(src);
  const set = m ? { src: `/products/${m[1]}-800.webp`, srcSet: `/products/${m[1]}-160.webp 160w, /products/${m[1]}-400.webp 400w, /products/${m[1]}-800.webp 800w`, sizes } : { src };
  // eslint-disable-next-line @next/next/no-img-element
  return <img {...set} alt={alt} width={800} height={800} loading={eager ? "eager" : "lazy"} fetchPriority={eager ? "high" : undefined} decoding={eager ? "sync" : "async"} className={cn("aspect-square w-full object-cover", className)} />;
}

export function TabLink({ href, active, children }: { href: string; active?: boolean; children: ReactNode }) {
  return (
    <Link href={href} className={cn("whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition", active ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface2 hover:text-fg")}>
      {children}
    </Link>
  );
}

/** Where you are: Home / Category / Product. The last item is the current page. */
export function Breadcrumbs({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="text-sm text-muted">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {items.map((it, i) => (
          <li key={it.label} className="flex items-center gap-2">
            {it.href && i < items.length - 1 ? <Link href={it.href} className="transition hover:text-fg">{it.label}</Link> : <span aria-current={i === items.length - 1 ? "page" : undefined} className={i === items.length - 1 ? "line-clamp-1 text-fg" : ""}>{it.label}</span>}
            {i < items.length - 1 && <span aria-hidden className="text-line">/</span>}
          </li>))}
      </ol>
    </nav>
  );
}

/** Maker colour bands, in order. Fixed fills (see .field-*), so contrast holds in both themes. */
export const STALL_BANDS = ["field-peacock", "field-sun", "field-gulabi", "field-ink"] as const;

/** A maker keeps one colour everywhere (cart, order tickets, product page), derived from a stable key, so "one cart, many makers" reads at a glance. */
export function makerBand(key: string) {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return STALL_BANDS[h % STALL_BANDS.length];
}

/** A customer-facing "ticket": a 2px ink frame with a coloured stall band on top. Use `index` to cycle the band colour. */
export function Ticket({ index = 0, maker, title, sub, right, children, className }: { index?: number; maker?: string; title: ReactNode; sub?: ReactNode; right?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-xl border-2 border-ink bg-surface", className)}>
      <div className={cn("flex items-center justify-between gap-3 px-5 py-3", (maker ? makerBand(maker) : STALL_BANDS[index % STALL_BANDS.length]))}>
        <div className="min-w-0"><div className="font-display text-xl leading-tight">{title}</div>{sub && <div className="text-xs font-semibold">{sub}</div>}</div>
        {right && <span className="shrink-0 rounded-full bg-surface px-2.5 py-1 text-fg">{right}</span>}
      </div>
      {children && <div className="space-y-5 p-5">{children}</div>}
    </div>
  );
}

/** Placed, Accepted, Packed, Shipped, Delivered as a route: finished stops are peacock, the current stop is mango. */
export function OrderProgress({ steps, current, label }: { steps: { key: string; label: string }[]; current: number; label: string }) {
  return (
    <ol className="flex items-start" aria-label={label}>
      {steps.map((st, i) => (
        <li key={st.key} aria-current={i === current ? "step" : undefined} className="relative flex flex-1 flex-col items-center gap-1.5 text-center text-xs">
          {i > 0 && <span aria-hidden className={cn("absolute right-1/2 top-[13px] h-1 w-full -translate-y-1/2", i <= current ? "bg-accent" : "bg-line")} />}
          <span className={cn("relative grid size-7 place-items-center rounded-full border-2", i < current && "border-accent bg-accent text-accent-fg", i === current && "border-ink bg-sun text-sun-fg ring-4 ring-sun/40", i > current && "border-line bg-surface text-line")}>{i <= current ? <CheckCircle2 className="size-4" aria-hidden /> : <Circle className="size-3" aria-hidden />}</span>
          <span className={cn("capitalize", i <= current ? "font-semibold" : "text-muted")}>{st.label}</span>
        </li>
      ))}
    </ol>
  );
}
