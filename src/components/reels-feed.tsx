"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { Bookmark, Check, ChevronDown, ChevronUp, Flag, Heart, Loader2, Maximize, Minimize, Pause, Play, Share2, ShoppingBag, Star, Store, Volume2, VolumeX, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAfterLoad } from "@/lib/use-after-load";
import { useT } from "./lang";
import { HeartButton, useWishlist } from "./wishlist";
import { AddToCart, useCart } from "./cart";
import { ShareButton } from "./share-button";
import { btn, ProductArt } from "./ui";
import { toItem, type FeedItem } from "@/modules/reels/dto";

export type { FeedItem } from "@/modules/reels/dto";
export interface FeedCategory { slug: string; name: string }

const RM = "(prefers-reduced-motion: reduce)";
const subscribeRM = (cb: () => void) => { const m = matchMedia(RM); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); };
const MD = "(min-width: 768px)";
const subscribeMD = (cb: () => void) => { const m = matchMedia(MD); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); };
const DOUBLE_TAP_MS = 280;
// Light round buttons on top of the video: a 44px touch target that covers as little of the picture as possible.
const fab = "grid size-11 place-items-center rounded-full bg-black/40 text-white transition hover:bg-black/55 active:scale-95";

/**
 * Vertical, one-ad-per-screen feed (scroll snap). Only the ad on screen and its neighbours are fully
 * built; the ad on screen and the next one get a <video>, and only once the page has loaded and the main
 * thread is idle, so the first paint and the page's own start-up are not competing with video decoding.
 * Playback progress is written straight to the DOM, so a playing video never re-renders the feed.
 * Feed links use prefetch={false}: prefetching shop and product pages would compete with the first screen.
 * Category chips filter the feed; tap pauses, double-tap saves to the wishlist; on desktop a side panel
 * shows the product in the current ad.
 */
/** `shop`: the feed is showing one shop's ads (from its shop page); `startIndex`: open at this ad. */
export function ReelsFeed({ items: first, categories, shop, startIndex = 0, more = false, shopId }: { items: FeedItem[]; categories: FeedCategory[]; shop?: { id: string; name: string }; startIndex?: number; /** More database-backed reels can be loaded from /api/reels/feed. */ more?: boolean; shopId?: string }) {
  const t = useT();
  const [items, setItems] = useState(first);
  const [hasMore, setHasMore] = useState(more);
  const [loadingMore, setLoadingMore] = useState(false);
  const itemsRef = useRef(items);
  useEffect(() => { itemsRef.current = items; }, [items]);
  const [mine, setMine] = useState<Record<string, { likes: number; liked: boolean; saved: boolean }>>({});
  const [reporting, setReporting] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; signIn?: boolean } | null>(null);
  const [buffering, setBuffering] = useState(false);
  const seen = useRef<Set<string>>(new Set());
  const state = (it: FeedItem) => mine[it.id] ?? (it.real ? { likes: it.real.likes, liked: it.real.liked, saved: it.real.saved } : null);
  const say = (text: string, signIn?: boolean) => { setNotice({ text, signIn }); window.setTimeout(() => setNotice(null), 4000); };
  /** Fire-and-forget analytics for database-backed reels. The server counts each viewer once a day, so repeating is harmless. */
  const track = (it: FeedItem, kind: "view" | "product_click" | "share", product?: string) => { if (!it.real) return; void fetch(`/api/reels/${it.id}/event`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, product }), keepalive: true }).catch(() => {}); };
  async function toggle(it: FeedItem, kind: "like" | "save") {
    const cur = state(it); if (!cur) return;
    const next = { ...cur, ...(kind === "like" ? { liked: !cur.liked, likes: cur.likes + (cur.liked ? -1 : 1) } : { saved: !cur.saved }) };
    setMine((m) => ({ ...m, [it.id]: next }));
    const r = await fetch(`/api/reels/${it.id}/toggle`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind }) }).catch(() => null);
    if (!r || !r.ok) { setMine((m) => ({ ...m, [it.id]: cur })); if (r?.status === 401) say(t("reels.signIn"), true); }
  }
  async function sendReport(it: FeedItem, reason: string) {
    const r = await fetch(`/api/reels/${it.id}/report`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason }) }).catch(() => null);
    setReporting(null);
    if (r?.status === 401) say(t("reels.signIn"), true); else say(r?.ok ? t("reels.reportThanks") : (await r?.json().catch(() => null))?.error ?? "Could not send the report.");
  }
  async function shareReel(it: FeedItem) {
    const url = `${location.origin}/reels?r=${it.id}`;
    track(it, "share");
    try { if (navigator.share) { await navigator.share({ title: it.caption.slice(0, 60) || it.shop.name, url }); return; } await navigator.clipboard.writeText(url); say(t("share.copied")); } catch { /* cancelled */ }
  }
  const box = useRef<HTMLDivElement>(null);
  const vids = useRef<Map<number, HTMLVideoElement>>(new Map());
  const reduced = useSyncExternalStore(subscribeRM, () => matchMedia(RM).matches, () => false);
  // The side panel exists only on desktop; phones never build it.
  const desktop = useSyncExternalStore(subscribeMD, () => matchMedia(MD).matches, () => false);
  const [cat, setCat] = useState("");
  const [active, setActive] = useState(startIndex);
  // Opened at a particular ad (a shop page tile): jump straight there.
  useEffect(() => {
    if (startIndex && box.current) box.current.scrollTo({ top: startIndex * box.current.clientHeight });
  }, [startIndex]);
  const [muted, setMuted] = useState(true);
  /**
   * null = default: always autoplay (muted). Shoppers asked for no play button, so this ignores the
   * reduced-motion setting; tap-to-pause and the pause button stay available. true/false = the user's choice.
   */
  const [userPaused, setUserPaused] = useState<boolean | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [missing, setMissing] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const mediaReady = useAfterLoad();
  const bar = useRef<HTMLDivElement | null>(null);
  const showProgress = (p: number) => { if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, p)})`; };
  const [burst, setBurst] = useState<{ key: number; id: string; x: number; y: number } | null>(null);
  const [toast, setToast] = useState<{ kind: "cart" | "wish"; key: number } | null>(null);
  const { add, setOpen: openCart } = useCart();
  const wish = useWishlist();
  // `blocked` (the browser refused autoplay, e.g. iPhone Low Power Mode) is not shown as a pause: the
  // video starts on the viewer's next touch, swipe or key press (see below).
  const paused = userPaused ?? false;
  const shown = cat ? items.filter((it) => it.product.category === cat) : items;
  const current = shown[Math.min(active, shown.length - 1)];

  const seq = useRef(0);
  const flash = (kind: "cart" | "wish") => {
    const key = ++seq.current;
    setToast({ kind, key });
    window.setTimeout(() => setToast((cur) => (cur?.key === key ? null : cur)), 2600);
  };
  // Add without opening the cart drawer, so the video keeps playing; a short toast confirms it.
  const addToCart = (id: string) => { add(id, 1, { open: false }); flash("cart"); };

  const pick = (slug: string) => {
    setCat(slug);
    setActive(0);
    setUserPaused(null);
    setBlocked(false);
    setExpanded(null);
    box.current?.scrollTo({ top: 0 });
  };

  // Called when a reel becomes the one on screen (from the observer, not an effect): count a view once for database-backed reels, and load the next page when the end is near.
  function shownAt(i: number) {
    const list = itemsRef.current.filter((x) => !cat || x.product.category === cat), it = list[i];
    if (it?.real && !seen.current.has(it.id)) { seen.current.add(it.id); track(it, "view"); }
    const all = itemsRef.current, before = all[all.length - 1]?.real?.publishedAt;
    if (hasMore && !loadingMore && !cat && before && i >= list.length - 3) {
      setLoadingMore(true);
      fetch(`/api/reels/feed?before=${encodeURIComponent(before)}&limit=8${shopId ? `&shop=${shopId}` : ""}`).then((r) => r.json()).then((j: { items?: Parameters<typeof toItem>[0][] }) => {
        const add = (j.items ?? []).map(toItem);
        setItems((cur) => [...cur, ...add.filter((a) => !cur.some((c) => c.id === a.id))]);
        if (add.length < 8) setHasMore(false);
      }).catch(() => setHasMore(false)).finally(() => setLoadingMore(false));
    }
  }

  // Which ad fills the screen.
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting && e.intersectionRatio >= 0.6) {
            const i = Number((e.target as HTMLElement).dataset.i);
            shownAt(i);
            setActive((cur) => {
              if (cur !== i) { setUserPaused(null); setBlocked(false); setExpanded(null); }
              return i;
            });
          }
        }
      },
      { root, threshold: [0.6] },
    );
    root.querySelectorAll<HTMLElement>("[data-i]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.length, cat]);

  // Play the active ad, pause the rest. Mute is applied as a property (the attribute does not update).
  // Only NotAllowedError means "autoplay blocked"; AbortError just means a play() was superseded (the
  // user scrolled on, or the video unmounted) and must not pause the ad that is now on screen.
  useEffect(() => {
    // A new ad starts with an empty progress bar (bars are written directly, outside React).
    box.current?.querySelectorAll<HTMLElement>("[data-bar]").forEach((b) => { if (b !== bar.current) b.style.transform = ""; });
    vids.current.forEach((v, i) => {
      v.muted = muted;
      if (i === active && !paused) {
        v.play().catch((e: unknown) => { if ((e as Error)?.name === "NotAllowedError") setBlocked(true); });
      } else v.pause();
    });
  }, [active, paused, muted, mediaReady, cat]);

  // Autoplay refused: play() inside the very next user gesture is always allowed (and unlocks the element
  // on iOS), so start the ad on any touch, swipe, click or key press. No play button needed.
  const gestureStart = useRef(-1e9);
  useEffect(() => {
    if (!blocked || paused) return;
    const retry = (e: Event) => {
      const v = vids.current.get(active);
      if (!v) return;
      gestureStart.current = e.timeStamp;
      v.play().then(() => setBlocked(false)).catch(() => {});
    };
    const events = ["pointerup", "touchend", "click", "keydown"] as const;
    events.forEach((e) => window.addEventListener(e, retry, { capture: true, passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, retry, { capture: true }));
  }, [blocked, active, paused]);

  // Tap = play/pause, double-tap = save to wishlist with a heart burst. The single tap waits briefly so a
  // double-tap never also pauses. Keyboard activation (detail 0) toggles at once.
  const pausedRef = useRef(paused);
  useEffect(() => { pausedRef.current = paused; });
  const lastTap = useRef(0);
  const tapTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(tapTimer.current), []);
  const onTap = (e: MouseEvent<HTMLButtonElement>, i: number, it: FeedItem) => {
    if (i !== active) return;
    // Autoplay was refused: this tap is what starts the video (the gesture listener above), so don't pause.
    // The click can arrive after playback already began, hence the short window as well.
    if (blocked || e.timeStamp - gestureStart.current < 700) return;
    if (e.detail === 0) { setUserPaused(!paused); return; }
    const now = e.timeStamp;
    if (e.detail >= 2 || now - lastTap.current < DOUBLE_TAP_MS) {
      window.clearTimeout(tapTimer.current);
      lastTap.current = 0;
      const r = e.currentTarget.getBoundingClientRect();
      const key = ++seq.current;
      setBurst({ key, id: it.id, x: e.clientX - r.left, y: e.clientY - r.top });
      window.setTimeout(() => setBurst((cur) => (cur?.key === key ? null : cur)), 900);
      if (!wish.has(it.product.id)) { wish.toggle(it.product.id); flash("wish"); }
      return;
    }
    lastTap.current = now;
    window.clearTimeout(tapTimer.current);
    tapTimer.current = window.setTimeout(() => { lastTap.current = 0; setUserPaused(!pausedRef.current); }, DOUBLE_TAP_MS);
  };

  const go = useCallback((i: number) => {
    const root = box.current;
    if (!root) return;
    const n = Math.max(0, Math.min(shown.length, i)); // shown.length = the end card
    root.scrollTo({ top: n * root.clientHeight, behavior: reduced ? "auto" : "smooth" });
  }, [shown.length, reduced]);

  // Desktop "Shorts" stage: real browser fullscreen for the player + panel together.
  const stage = useRef<HTMLDivElement>(null);
  const [fs, setFs] = useState(false);
  useEffect(() => {
    const sync = () => setFs(!!stage.current && document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const toggleFs = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else stage.current?.requestFullscreen?.().catch(() => {});
  }, []);
  // The cart drawer lives outside the stage, so leave fullscreen when it opens (e.g. Add to cart in the panel).
  const { open: cartOpen } = useCart();
  useEffect(() => {
    if (cartOpen && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, [cartOpen]);
  // Desktop only: the stage fills the screen, so the page behind it must not scroll.
  useEffect(() => {
    if (!desktop) return;
    const html = document.documentElement;
    html.style.overflow = "hidden";
    return () => { html.style.overflow = ""; };
  }, [desktop]);
  // Keep the current ad in place when the player changes size (window resize, entering fullscreen).
  const activeRef = useRef(active);
  useEffect(() => { activeRef.current = active; });
  useEffect(() => {
    const root = box.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { root.scrollTop = activeRef.current * root.clientHeight; });
    ro.observe(root);
    return () => ro.disconnect();
  }, []);

  // Keyboard, page-wide (no need to click the video first): Up/Down or Page Up/Down (also K/J) move between
  // ads, Space pauses, M mutes, F toggles fullscreen, Esc leaves it. Ignored while typing, with modifier
  // keys, or while a pop-up (cart, quick view...) is open; Space keeps its normal job on buttons and links.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']")) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const k = e.key;
      if (k === "ArrowDown" || k === "PageDown" || k === "j") { e.preventDefault(); go(active + 1); }
      else if (k === "ArrowUp" || k === "PageUp" || k === "k") { e.preventDefault(); go(active - 1); }
      else if (k === " ") {
        if (el?.closest("a, button:not([data-tap]), summary, [role='button']")) return;
        e.preventDefault();
        if (active < shown.length) setUserPaused(!paused);
      }
      else if (k === "m" || k === "M") setMuted((m) => !m);
      else if ((k === "f" || k === "F") && desktop) toggleFs();
      else if (k === "Escape" && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, active, paused, shown.length, desktop, toggleFs]);
  const slideLabel = active < shown.length && shown[active] ? t("samples.slide", { i: active + 1, n: shown.length, shop: shown[active].shop.name }) : t("samples.end.title");

  // Category chips only make sense with more than one category.
  const chips = categories.length > 1 ? [{ slug: "", name: t("shop.all") }, ...categories] : [];
  return (
    <div
      ref={stage}
      data-samples-stage
      className={cn("relative md:fixed md:inset-x-0 md:bottom-0 md:top-16 md:z-[25] md:flex md:flex-col md:bg-bg md:px-6", fs && "md:top-0")}
    >
      {/* Screen readers hear which ad is on screen as it changes (keys, scroll or auto-advance). */}
      <p className="sr-only" aria-live="polite">{slideLabel}</p>
      {/* Phone: title + chips float over the video. Desktop: a row above the player. */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-[36] bg-gradient-to-b from-black/55 to-transparent px-4 pb-6 pt-[max(0.75rem,env(safe-area-inset-top))] text-white md:pointer-events-auto md:static md:z-auto md:shrink-0 md:bg-none md:px-0 md:py-3 md:text-fg">
        <p className="flex items-center justify-between text-base font-semibold tracking-tight md:hidden">
          {t("samples.title")}
          <span aria-hidden className="text-sm font-medium tabular-nums text-white/80">{Math.min(active + 1, shown.length)} / {shown.length}</span>
        </p>
        {(categories.length > 1 || shop) && (
          <div role="group" aria-label={t("samples.filter")} className="no-scrollbar pointer-events-auto -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 md:mx-0 md:mt-0 md:justify-center md:px-0">
            {shop && (
              <Link prefetch={false} href="/reels" aria-label={`${t("samples.fromShop", { shop: shop.name })}. ${t("samples.showAll")}`} className="flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-white px-3.5 text-sm font-medium text-black md:bg-accent md:text-accent-fg">
                {t("samples.fromShop", { shop: shop.name })}<X className="size-3.5" aria-hidden />
              </Link>
            )}
            {chips.map((c) => {
              const on = c.slug === cat;
              return (
                <button
                  key={c.slug || "all"}
                  type="button"
                  aria-pressed={on}
                  onClick={() => pick(c.slug)}
                  className={cn(
                    "h-8 shrink-0 rounded-full px-3.5 text-sm font-medium transition",
                    on ? "bg-white text-black md:bg-accent md:text-accent-fg" : "bg-black/40 text-white hover:bg-black/55 md:border md:border-line md:bg-surface md:text-fg md:hover:bg-surface2",
                  )}
                >
                  {c.name}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="md:flex md:min-h-0 md:flex-1 md:items-stretch md:justify-center md:gap-4 md:pb-4">
        <div
          ref={box}
          tabIndex={0}
          aria-describedby="samples-keys"
          role="region"
          aria-roledescription="carousel"
          aria-label={t("samples.feed")}
          className="fixed inset-0 z-[35] snap-y snap-mandatory overflow-y-auto overscroll-y-contain bg-black text-white outline-none no-scrollbar md:static md:z-auto md:aspect-[9/16] md:h-full md:shrink-0 md:rounded-2xl md:focus-visible:ring-4 md:focus-visible:ring-fg/20"
        >
          {shown.map((it, i) => {
            const near = mediaReady && (i === active || i === active + 1) && !missing[it.id];
            // Only the opening ad's images load with the page; the next ad's poster and thumbnail wait for
            // mediaReady, so nothing competes with the first screen.
            const images = i === startIndex || mediaReady;
            // Far-away ads are just an empty, snap-able slide until the viewer gets close.
            // Before mediaReady only the first screen is built; the next ad fills in right after load.
            if (Math.abs(i - active) > 1 || (!mediaReady && i !== active)) {
              return (
                <section key={it.id} data-i={i} aria-roledescription="slide" aria-label={t("samples.slide", { i: i + 1, n: shown.length, shop: it.shop.name })} className="relative h-full w-full snap-start snap-always overflow-hidden bg-black">
                  {i === active + 2 && mediaReady && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={it.poster} alt="" width={540} height={960} loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
                  )}
                </section>
              );
            }
            const isActive = i === active;
            const open = expanded === it.id;
            return (
              <section
                key={it.id}
                data-i={i}
                aria-roledescription="slide"
                aria-label={t("samples.slide", { i: i + 1, n: shown.length, shop: it.shop.name })}
                className="relative h-full w-full snap-start snap-always overflow-hidden"
              >
                {/* Poster: always rendered underneath; the first one is the LCP image. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {images && <img src={it.poster} alt="" width={540} height={960} loading={i === startIndex ? "eager" : "lazy"} fetchPriority={i === startIndex ? "high" : undefined} decoding={i === startIndex ? "sync" : "async"} className="absolute inset-0 h-full w-full object-cover" />}
                {near && (
                  <video
                    ref={(el) => { if (el) vids.current.set(i, el); else vids.current.delete(i); }}
                    src={it.video}
                    poster={it.poster}
                    muted
                    playsInline
                    preload="auto"
                    aria-label={it.caption}
                    onTimeUpdate={isActive ? (e) => showProgress(e.currentTarget.currentTime / (e.currentTarget.duration || it.durationSec)) : undefined}
                    // Finished: move on to the next ad, unless the viewer opened the caption to read it (then replay).
                    onEnded={isActive ? (e) => { if (open) { e.currentTarget.currentTime = 0; e.currentTarget.play().catch(() => {}); } else go(i + 1); } : undefined}
                    onError={() => setMissing((m) => ({ ...m, [it.id]: true }))}
                    onWaiting={isActive ? () => setBuffering(true) : undefined}
                    onStalled={isActive ? () => setBuffering(true) : undefined}
                    onPlaying={isActive ? () => setBuffering(false) : undefined}
                    onCanPlay={isActive ? () => setBuffering(false) : undefined}
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                )}
                {/* Tap anywhere on the video to pause / play; double-tap to save. */}
                <button
                  type="button"
                  data-tap
                  onClick={(e) => onTap(e, i, it)}
                  aria-label={paused ? t("samples.play") : t("samples.pause")}
                  className="absolute inset-0 z-10 cursor-pointer touch-manipulation"
                />
                {burst?.id === it.id && (
                  <Heart key={burst.key} aria-hidden className="heart-burst pointer-events-none absolute z-20 size-24 fill-white text-white drop-shadow-[0_4px_16px_rgb(0_0_0/0.45)]" style={{ left: burst.x - 48, top: burst.y - 48 }} />
                )}
                {isActive && buffering && !paused && (
                  <span role="status" className="pointer-events-none absolute left-1/2 top-1/2 z-20 grid size-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/45"><Loader2 className="size-7 animate-spin" aria-hidden /><span className="sr-only">{t("reels.buffering")}</span></span>
                )}
                {isActive && paused && (
                  <span className="pointer-events-none absolute left-1/2 top-1/2 z-20 grid size-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/50" aria-hidden>
                    <Play className="ml-1 size-7 fill-white" />
                  </span>
                )}
                {/* Progress */}
                <div className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 bg-white/25" aria-hidden>
                  <div ref={isActive ? bar : undefined} data-bar className="h-full origin-left scale-x-0 bg-white transition-transform duration-200 ease-linear" />
                </div>
                {missing[it.id] && <p className="absolute inset-x-4 top-24 z-20 rounded-lg bg-black/60 px-3 py-2 text-xs">{t("samples.unavailable")}</p>}

                {/* Overlay */}
                <div className={cn("pointer-events-none absolute inset-0 z-20 bg-gradient-to-t via-transparent to-transparent", open ? "from-black/90 via-black/40" : "from-black/70")} aria-hidden />
                <div className="absolute inset-x-0 bottom-0 z-30 flex items-end gap-3 px-4 pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-5">
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div className="flex items-center gap-2">
                      <Link prefetch={false} href={`/store/${it.shop.id}`} className="flex min-w-0 items-center gap-2 text-sm font-semibold [text-shadow:0_1px_2px_rgb(0_0_0/0.5)] hover:underline">
                        <span className="grid size-7 shrink-0 place-items-center rounded-full border border-white/60 bg-sun text-xs font-bold text-sun-fg" style={it.shop.hue !== undefined ? { background: `hsl(${it.shop.hue} 70% 90%)` } : undefined} aria-hidden>{it.shop.emoji ?? it.shop.name.charAt(0)}</span>
                        <span className="truncate">{it.shop.name}</span>
                      </Link>
                      {!it.real && <span className="rounded border border-white/50 px-1.5 text-[10px] font-medium uppercase tracking-wide text-white/85">{t("samples.ad")}</span>}
                    </div>
                    <div>
                      <p id={`cap-${it.id}`} className={cn("text-sm leading-snug text-white/95 [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]", !open && "line-clamp-2")}>{it.caption}</p>
                      {it.caption.length > 80 && (
                        <button type="button" aria-expanded={open} aria-controls={`cap-${it.id}`} onClick={() => setExpanded(open ? null : it.id)} className="mt-0.5 text-xs font-semibold text-white/80 hover:text-white">
                          {open ? t("samples.less") : t("samples.more")}
                        </button>
                      )}
                    </div>
                    {/* Phone: slim product bar (desktop shows the side panel instead). */}
                    <Link prefetch={false} href={`/product/${it.product.id}`} onClick={() => track(it, "product_click", it.product.id)} className="flex items-center gap-2.5 rounded-xl bg-black/50 p-1.5 pr-2 ring-1 ring-white/15 transition hover:bg-black/60 md:hidden">
                      <span className="size-10 shrink-0 overflow-hidden rounded-lg bg-white/10">{mediaReady && <ProductArt src={it.product.image} alt="" sizes="40px" />}</span>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-[13px] font-medium leading-tight">{it.product.title}</span>
                        <span className="block text-xs tabular-nums text-white/80">{it.product.price}</span>
                      </span>
                      <span className="shrink-0 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-black">{t("samples.viewProduct")}</span>
                    </Link>
                    {it.more && it.more.length > 0 && (
                      <ul aria-label={t("reels.moreProducts")} className="no-scrollbar flex gap-2 overflow-x-auto md:hidden">
                        {it.more.map((x) => (
                          <li key={x.id} className="shrink-0"><Link prefetch={false} href={`/product/${x.id}`} onClick={() => track(it, "product_click", x.id)} className="flex items-center gap-2 rounded-lg bg-black/50 p-1.5 pr-3 text-xs ring-1 ring-white/15 hover:bg-black/60"><span className="size-8 shrink-0 overflow-hidden rounded-md bg-white/10"><ProductArt src={x.image} alt="" sizes="32px" /></span><span className="max-w-32 truncate">{x.title}</span><span className="tabular-nums text-white/80">{x.price}</span></Link></li>))}
                      </ul>)}
                  </div>
                  <div className="flex shrink-0 flex-col items-center gap-2.5 pb-0.5">
                    {state(it) ? (<>
                      <button type="button" onClick={() => toggle(it, "like")} aria-pressed={state(it)!.liked} aria-label={state(it)!.liked ? t("reels.liked") : t("reels.like")} className="flex flex-col items-center gap-0.5">
                        <span className={cn(fab, state(it)!.liked && "!bg-pop !text-pop-fg")}><Heart className={cn("size-5", state(it)!.liked && "fill-current")} aria-hidden /></span>
                        <span className="text-xs tabular-nums [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]">{state(it)!.likes}</span>
                      </button>
                      <button type="button" onClick={() => toggle(it, "save")} aria-pressed={state(it)!.saved} aria-label={state(it)!.saved ? t("reels.saved") : t("reels.save")} className={cn(fab, state(it)!.saved && "!bg-sun !text-sun-fg")}><Bookmark className={cn("size-5", state(it)!.saved && "fill-current")} aria-hidden /></button>
                    </>) : <HeartButton id={it.product.id} title={it.product.title} overlay className={cn(fab, "shadow-none")} />}
                    <button
                      type="button"
                      onClick={() => addToCart(it.product.id)}
                      disabled={it.product.stock < 1}
                      aria-label={it.product.stock < 1 ? t("samples.soldOut") : `${t("samples.addToCart")}: ${it.product.title}`}
                      className={cn(fab, "disabled:opacity-40")}
                    >
                      {toast?.kind === "cart" && isActive ? <Check className="size-5" /> : <ShoppingBag className="size-5" />}
                    </button>
                    {it.real ? <button type="button" onClick={() => shareReel(it)} aria-label={t("reels.shareReel")} className={fab}><Share2 className="size-5" aria-hidden /></button> : <ShareButton path={`/product/${it.product.id}`} title={it.product.title} variant="overlay" />}
                    {it.real && <button type="button" onClick={() => setReporting(it.id)} aria-label={t("reels.report")} className={cn(fab, "size-9")}><Flag className="size-4" aria-hidden /></button>}
                    <button
                      type="button"
                      onClick={() => setMuted((m) => !m)}
                      aria-pressed={!muted}
                      aria-label={muted ? t("samples.soundOn") : t("samples.soundOff")}
                      className={fab}
                    >
                      {muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
                    </button>
                    {isActive && (
                      <button type="button" onClick={() => setUserPaused(!paused)} aria-label={paused ? t("samples.play") : t("samples.pause")} className={cn(fab, "hidden md:grid")}>
                        {paused ? <Play className="size-5" /> : <Pause className="size-5" />}
                      </button>
                    )}
                  </div>
                </div>
              </section>
            );
          })}
          {/* End card: after the last ad. */}
          <section data-i={shown.length} aria-roledescription="slide" aria-label={t("samples.end.title")} className="relative grid h-full w-full snap-start snap-always place-items-center bg-black px-6 pb-[calc(4.5rem+env(safe-area-inset-bottom))] text-center md:pb-6">
            <div className="w-full max-w-xs space-y-4">
              <span className="mx-auto grid size-14 place-items-center rounded-full bg-white/10" aria-hidden><Check className="size-7" /></span>
              <h2 className="text-xl font-semibold tracking-tight">{t("samples.end.title")}</h2>
              <p className="text-sm leading-relaxed text-white/75">{t("samples.end.body", { n: shown.length })}</p>
              <div className="flex flex-col gap-2 pt-2">
                <button type="button" onClick={() => go(0)} className="h-11 rounded-xl bg-white font-semibold text-black transition hover:bg-white/90">{t("samples.end.again")}</button>
                {cat && <button type="button" onClick={() => pick("")} className="h-11 rounded-xl border border-white/30 font-medium transition hover:bg-white/10">{t("samples.end.all")}</button>}
                <Link prefetch={false} href="/search" className="grid h-11 place-items-center rounded-xl border border-white/30 font-medium transition hover:bg-white/10">{t("samples.end.browse")}</Link>
              </div>
            </div>
          </section>
        </div>

        {/* Desktop: previous / next */}
        <div className="hidden flex-col justify-center gap-3 md:flex">
          <button type="button" onClick={() => go(active - 1)} disabled={active === 0} aria-label={t("samples.prev")} className="grid size-11 place-items-center rounded-full border border-line bg-surface transition hover:bg-surface2 disabled:opacity-40"><ChevronUp className="size-5" /></button>
          <span aria-hidden className="text-center text-xs tabular-nums text-muted">{Math.min(active + 1, shown.length)} / {shown.length}</span>
          <button type="button" onClick={() => go(active + 1)} disabled={active >= shown.length} aria-label={t("samples.next")} className="grid size-11 place-items-center rounded-full border border-line bg-surface transition hover:bg-surface2 disabled:opacity-40"><ChevronDown className="size-5" /></button>
          <button type="button" onClick={toggleFs} aria-pressed={fs} aria-label={fs ? t("samples.exitFullscreen") : t("samples.fullscreen")} title={fs ? t("samples.exitFullscreen") : t("samples.fullscreen")} className="mt-3 grid size-11 place-items-center rounded-full border border-line bg-surface transition hover:bg-surface2">
            {fs ? <Minimize className="size-5" aria-hidden /> : <Maximize className="size-5" aria-hidden />}
          </button>
        </div>
        <p id="samples-keys" className="sr-only">{t("samples.keys")}</p>

        {current && (desktop ? <AdPanel key={current.id} it={current} roomBelow={!fs} onProduct={(id) => track(current, "product_click", id)} /> : <div aria-hidden className="hidden w-80 shrink-0 md:block" />)}
      </div>

      {reporting && (
        <div role="dialog" aria-modal="true" aria-label={t("reels.reportTitle")} className="fixed inset-0 z-[60] grid place-items-end bg-black/50 p-4 sm:place-items-center" onClick={() => setReporting(null)}>
          <form onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); const it = items.find((x) => x.id === reporting); const v = String(new FormData(e.currentTarget).get("reason") ?? ""); if (it) void sendReport(it, v); }} className="pop w-full max-w-sm space-y-3 rounded-xl border-2 border-ink bg-bg p-5 text-fg">
            <h2 className="font-display text-xl">{t("reels.reportTitle")}</h2>
            <textarea name="reason" required minLength={3} maxLength={500} rows={3} autoFocus placeholder={t("reels.reportPlaceholder")} className="w-full rounded-lg border-2 border-line bg-surface p-2 text-sm" />
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setReporting(null)} className="inline-flex h-10 items-center rounded-full border-2 border-ink px-4 text-sm font-semibold">{t("reels.cancel")}</button><button className="inline-flex h-10 items-center rounded-full bg-accent px-4 text-sm font-semibold text-accent-fg">{t("reels.reportSend")}</button></div>
          </form>
        </div>)}
      {notice && (
        <div role="status" className="pop fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[45] mx-auto flex max-w-sm items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 text-sm text-black shadow-xl md:bottom-6">
          <span>{notice.text}</span>{notice.signIn && <Link prefetch={false} href="/login?next=%2Freels" className="font-semibold underline underline-offset-4">Sign in</Link>}
        </div>)}
      {toast && (
        <div role="status" className="pop fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[45] mx-auto flex max-w-sm items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 text-sm text-black shadow-xl md:bottom-6">
          <span className="flex items-center gap-2 font-medium">
            {toast.kind === "cart" ? <Check className="size-4" aria-hidden /> : <Heart className="size-4 fill-bad text-bad" aria-hidden />}
            {toast.kind === "cart" ? t("samples.added") : t("samples.liked")}
          </span>
          {toast.kind === "cart"
            ? <button type="button" onClick={() => openCart(true)} className="font-semibold underline underline-offset-4">{t("samples.viewCart")}</button>
            : <Link href="/wishlist" className="font-semibold underline underline-offset-4">{t("samples.viewWishlist")}</Link>}
        </div>
      )}
    </div>
  );
}

/** Desktop only: the product in the ad on screen, with live price, stock and Add to cart. */
function AdPanel({ it, roomBelow, onProduct }: { it: FeedItem; roomBelow: boolean; onProduct: (id: string) => void }) {
  const t = useT();
  const p = it.product;
  const [stockText, stockTone] = p.stock < 1 ? [t("out_of_stock"), "text-bad"] : p.stock <= p.lowStock ? [t("low_stock", { n: p.stock }), "text-warn"] : [t("in_stock"), "text-ok"];
  return (
    // On short screens the photo gives up height first (it can shrink); everything else keeps its size.
    <aside aria-label={t("samples.panel")} data-fly-root className={cn("fade-in hidden w-[22rem] shrink-0 flex-col gap-4 overflow-y-auto rounded-2xl border border-line bg-surface p-5 md:flex md:h-full [&>*]:shrink-0", roomBelow && "pb-20")}>
      <Link prefetch={false} href={`/store/${it.shop.id}`} className="flex items-center gap-2 text-sm hover:underline">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-sun text-sm font-bold text-sun-fg" style={it.shop.hue !== undefined ? { background: `hsl(${it.shop.hue} 70% 90%)` } : undefined} aria-hidden>{it.shop.emoji ?? it.shop.name.charAt(0)}</span>
        <span className="min-w-0"><span className="block truncate font-semibold">{it.shop.name}</span>{it.shop.city && <span className="block text-xs text-muted">{it.shop.city}</span>}</span>
      </Link>
      <Link prefetch={false} href={`/product/${p.id}`} onClick={() => onProduct(p.id)} className="block min-h-28 !shrink overflow-hidden rounded-xl bg-surface2"><ProductArt src={p.image} alt={p.title} sizes="320px" className="h-full" /></Link>
      <div>
        <Link prefetch={false} href={`/product/${p.id}`} onClick={() => onProduct(p.id)} className="text-lg font-semibold leading-snug tracking-tight hover:underline">{p.title}</Link>
        {p.ratingCount > 0 && <p className="mt-1 flex items-center gap-1 text-sm text-muted"><Star className="size-3.5 fill-fg text-fg" aria-hidden /> <span className="font-medium text-fg">{p.rating.toFixed(1)}</span> · {t("samples.ratings", { n: p.ratingCount })}</p>}
      </div>
      <div className="flex items-baseline gap-3"><span className="text-2xl font-semibold tabular-nums">{p.price}</span><span className={cn("text-sm", stockTone)}>{stockText}</span></div>
      <p className="line-clamp-4 text-sm leading-relaxed text-muted">{p.description}</p>
      <div className="mt-auto space-y-2 pt-1">
        <AddToCart id={p.id} stock={p.stock} className="h-11 w-full" />
        {it.more && it.more.length > 0 && (
          <div className="space-y-1.5 pb-1"><p className="text-xs font-semibold text-muted">{t("reels.moreProducts")}</p>
            <ul className="space-y-1.5">{it.more.map((x) => <li key={x.id}><Link prefetch={false} href={`/product/${x.id}`} onClick={() => onProduct(x.id)} className="flex items-center gap-2 rounded-lg border border-line p-1.5 text-sm hover:bg-surface2"><span className="size-9 shrink-0 overflow-hidden rounded-md bg-surface2"><ProductArt src={x.image} alt="" sizes="36px" /></span><span className="min-w-0 flex-1 truncate">{x.title}</span><span className="tabular-nums">{x.price}</span></Link></li>)}</ul></div>)}
        <Link prefetch={false} href={`/product/${p.id}`} onClick={() => onProduct(p.id)} className={cn(btn("outline", "md"), "h-10 w-full")}>{t("samples.viewProduct")}</Link>
        <Link prefetch={false} href={`/store/${it.shop.id}`} className="flex items-center justify-center gap-1.5 pt-1 text-sm text-muted transition hover:text-fg"><Store className="size-4" aria-hidden />{t("samples.moreFromShop", { shop: it.shop.name })}</Link>
      </div>
    </aside>
  );
}
