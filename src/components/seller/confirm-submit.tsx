"use client";
import type { ReactNode } from "react";
/** A submit button that asks first. Used for actions that cannot be undone. */
export function ConfirmButton({ message, className, children, disabled }: { message: string; className?: string; children: ReactNode; disabled?: boolean }) {
  return <button disabled={disabled} className={className} onClick={(e) => { if (!confirm(message)) e.preventDefault(); }}>{children}</button>;
}
