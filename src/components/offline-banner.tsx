"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { WifiOff, Wifi } from "lucide-react";
import { useT } from "./lang";

const subscribe = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => { window.removeEventListener("online", cb); window.removeEventListener("offline", cb); };
};

/** "You're offline" while the connection is down, then a short "Back online" when it returns. */
export function OfflineBanner() {
  const t = useT();
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  const [back, setBack] = useState(false);
  useEffect(() => {
    let timer = 0;
    const on = () => { setBack(true); window.clearTimeout(timer); timer = window.setTimeout(() => setBack(false), 2500); };
    window.addEventListener("online", on);
    return () => { window.removeEventListener("online", on); window.clearTimeout(timer); };
  }, []);
  if (online && !back) return null;
  return (
    <div role="status" className="pop fixed inset-x-4 top-3 z-[80] mx-auto flex max-w-md items-center gap-2.5 rounded-xl bg-fg px-4 py-3 text-sm text-bg shadow-xl">
      {online ? <Wifi className="size-4 shrink-0" aria-hidden /> : <WifiOff className="size-4 shrink-0" aria-hidden />}
      <span>{online ? t("browse.online") : t("browse.offline")}</span>
    </div>
  );
}
