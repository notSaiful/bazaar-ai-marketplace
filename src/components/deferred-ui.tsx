"use client";
import dynamic from "next/dynamic";
import { useAfterLoad } from "@/lib/use-after-load";

/**
 * Layout pieces that are not needed for the first screen, loaded only after the page has loaded (see
 * useAfterLoad). The dynamic imports live here, in a client component, because code splitting does not
 * apply when a Server Component (the layout) imports them directly.
 */
const GuidedTour = dynamic(() => import("./guided-tour").then((m) => m.GuidedTour), { ssr: false });
const Snow = dynamic(() => import("./snow").then((m) => m.Snow), { ssr: false });
const CompareTray = dynamic(() => import("./compare").then((m) => m.CompareTray), { ssr: false });
const OfflineBanner = dynamic(() => import("./offline-banner").then((m) => m.OfflineBanner), { ssr: false });
const AppInstallSetup = dynamic(() => import("./app-install").then((m) => m.AppInstallSetup), { ssr: false });
const LiveClock = dynamic(() => import("./live-clock").then((m) => m.LiveClock), { ssr: false });

/** Shoppers only: the first-visit tour, the compare tray and (Christmas look) the snow. */
export function DeferredShopUI() {
  const ready = useAfterLoad();
  if (!ready) return null;
  return (
    <>
      <Snow />
      <CompareTray />
      <GuidedTour />
    </>
  );
}

/** Everyone: a banner while the connection is down, plus the app manifest and offline-page service worker. */
export function DeferredOffline() {
  if (!useAfterLoad()) return null;
  return (
    <>
      <OfflineBanner />
      <AppInstallSetup />
    </>
  );
}

/** Footer clock in a fixed-height box, so nothing shifts when it appears (or when its two lines render). */
export function DeferredClock() {
  return <div className="h-10">{useAfterLoad() ? <LiveClock /> : null}</div>;
}
