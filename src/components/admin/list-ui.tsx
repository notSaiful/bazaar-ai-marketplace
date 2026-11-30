import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/** Builds a URL from the current filters with some values replaced (empty values are dropped). */
export function href(base: string, params: Record<string, string | undefined>, over: Record<string, string | number | undefined> = {}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...params, ...over })) if (v !== undefined && v !== "" && v !== null) q.set(k, String(v));
  return q.size ? `${base}?${q}` : base;
}

export function Pager({ base, params, page, total, size }: { base: string; params: Record<string, string | undefined>; page: number; total: number; size: number }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return <p className="text-sm text-muted">{total} result{total === 1 ? "" : "s"}</p>;
  const btn = "inline-flex size-10 items-center justify-center rounded-full border-2 border-ink transition hover:bg-sun hover:text-sun-fg aria-disabled:pointer-events-none aria-disabled:opacity-40";
  return (
    <nav aria-label="Pages" className="flex items-center justify-between gap-3 text-sm">
      <span className="text-muted tabular-nums">{(page - 1) * size + 1} to {Math.min(page * size, total)} of {total}</span>
      <span className="flex items-center gap-2">
        <Link href={href(base, params, { page: page - 1 })} aria-disabled={page <= 1} aria-label="Previous page" className={btn}><ChevronLeft className="size-4" aria-hidden /></Link>
        <span className="tabular-nums">Page {page} of {pages}</span>
        <Link href={href(base, params, { page: page + 1 })} aria-disabled={page >= pages} aria-label="Next page" className={btn}><ChevronRight className="size-4" aria-hidden /></Link>
      </span>
    </nav>
  );
}

/** Filter chips that act as links. */
export function Chips({ items, current, base, params, name }: { items: readonly (readonly [string, string])[]; current: string; base: string; params: Record<string, string | undefined>; name: string }) {
  return (
    <div role="group" aria-label={name} className="flex flex-wrap gap-2">
      {items.map(([k, l]) => <Link key={k} href={href(base, params, { [name]: k, page: undefined })} aria-current={current === k ? "true" : undefined} className={cn("rounded-full border-2 px-3.5 py-1.5 text-sm font-semibold transition", current === k ? "border-ink bg-sun text-sun-fg" : "border-line text-muted hover:text-fg")}>{l}</Link>)}
    </div>
  );
}

export const TH = "px-4 py-2.5 text-left text-xs font-semibold text-muted";
export const TD = "px-4 py-3 align-top";
