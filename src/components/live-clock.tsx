"use client";
import { useSyncExternalStore } from "react";
import { useLang } from "./lang";

/** One shared 1-second tick. The snapshot is a whole second so it stays stable between ticks. */
const subscribeTick = (cb: () => void) => { const id = setInterval(cb, 1000); return () => clearInterval(id); };
const readSecond = () => Math.floor(Date.now() / 1000);

/** Live India time, like a shop's "open now" clock. Renders nothing on the server and until hydrated (no mismatch). */
export function LiveClock() {
  const sec = useSyncExternalStore(subscribeTick, readSecond, () => 0);
  const loc = useLang() === "hi" ? "hi-IN-u-nu-latn" : "en-IN";
  if (!sec) return <span className="inline-block h-10" aria-hidden />;
  const now = new Date(sec * 1000);
  const tz = { timeZone: "Asia/Kolkata" } as const;
  return (
    <span className="block text-right">
      <span className="block text-sm font-medium tabular-nums">{now.toLocaleTimeString(loc, { ...tz, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })} IST</span>
      <span className="block text-xs text-muted">{now.toLocaleDateString(loc, { ...tz, weekday: "long", day: "numeric", month: "long", year: "numeric" })}</span>
    </span>
  );
}
