"use client";
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { useT } from "./lang";

/**
 * Mounted after the page has loaded: links the web app manifest (added now rather than in <head>, so the
 * browser doesn't fetch it and its icon during the first paint) and registers /sw.js (offline page only,
 * production only).
 */
export function AppInstallSetup() {
  useEffect(() => {
    if (!document.querySelector('link[rel="manifest"]')) {
      const link = document.createElement("link");
      link.rel = "manifest";
      link.href = "/manifest.webmanifest";
      document.head.appendChild(link);
    }
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  return null;
}

interface InstallEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

/**
 * Footer "Install the app" link. Shown only when the browser offers installation (Chrome, Edge, Samsung
 * Internet fire beforeinstallprompt); hidden once installed. iPhone users install from Safari's Share menu.
 */
export function InstallAppButton() {
  const t = useT();
  const [evt, setEvt] = useState<InstallEvent | null>(null);
  useEffect(() => {
    const offer = (e: Event) => { e.preventDefault(); setEvt(e as InstallEvent); };
    const done = () => setEvt(null);
    window.addEventListener("beforeinstallprompt", offer);
    window.addEventListener("appinstalled", done);
    return () => { window.removeEventListener("beforeinstallprompt", offer); window.removeEventListener("appinstalled", done); };
  }, []);
  if (!evt) return null;
  const install = async () => {
    await evt.prompt();
    await evt.userChoice.catch(() => null);
    setEvt(null);
  };
  return (
    <button type="button" onClick={install} className="flex items-center gap-1.5 text-left hover:text-muted">
      <Download className="size-3.5" aria-hidden />{t("browse.install")}
    </button>
  );
}
