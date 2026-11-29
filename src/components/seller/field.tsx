import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A labelled form control with an inline error and hint, wired for screen readers. */
export function Field({ id, label, error, hint, children, className, optional }: { id: string; label: string; error?: string; hint?: string; children: ReactNode; className?: string; optional?: boolean }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className="flex items-baseline justify-between gap-2 text-sm font-medium"><span>{label}</span>{optional && <span className="text-xs font-normal text-muted">Optional</span>}</label>
      {children}
      {error ? <p id={`${id}-err`} role="alert" className="text-xs text-bad">{error}</p> : hint ? <p id={`${id}-hint`} className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}
export const areaCls = "min-h-28 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-fg placeholder:text-muted focus-visible:outline-2";
export const errCls = "border-bad";
