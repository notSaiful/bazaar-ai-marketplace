"use client";
import { useEffect } from "react";

/** One first-party visit beacon per page load (the server de-duplicates within 30 minutes). No third-party scripts. */
export function TrackVisit({ funnelId }: { funnelId: string }) {
  useEffect(() => {
    const utm: Record<string, string> = {};
    new URLSearchParams(location.search).forEach((v, k) => { if (k.startsWith("utm_")) utm[k] = v.slice(0, 80); });
    void fetch("/api/growth/event", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ funnelId, event: "visit", utm }), keepalive: true }).catch(() => {});
  }, [funnelId]);
  return null;
}
