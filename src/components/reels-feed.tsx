"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { Bookmark, Check, ChevronDown, ChevronUp, Flag, Heart, Loader2, Pause, Play, ShoppingBag, Volume2, VolumeX } from "lucide-react";
import { useT } from "./lang";
import { HeartButton } from "./wishlist";
import { useCart } from "./cart";
import { ShareButton } from "./share-button";
import { ProductArt } from "./ui";
import { toItem, type FeedItem } from "@/modules/reels/dto";

export type { FeedItem } from "@/modules/reels/dto";

const ShareIcon = () => <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" /></svg>;
const noop = () => () => {};
const RM = "(prefers-reduced-motion: reduce)";
const subscribeRM = (cb: () => void) => { const m = matchMedia(RM); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); };

/**
 * Vertical, one-ad-per-screen feed (scroll snap). Only the ad on screen and the next one get a <video>
 * element; everything else is a poster image, so nothing else downloads. Videos mount after hydration so
 * the first poster is what the browser paints first (Lighthouse LCP).
 */
export function ReelsFeed({ items: first, more = false, startId }: { items: FeedItem[]; /** More reels may be loaded from /api/reels/feed. */ more?: boolean; startId?: string }) {
  const t = useT();
  const [items, setItems] = useState(first);
  const [hasMore, setHasMore] = useState(more);
  const [loadingMore, setLoadingMore] = useState(false);
  const itemsRef = useRef(items);
  useEffect(() => { itemsRef.current = items; }, [items]);
  const box = useRef<HTMLDivElement>(null);
  const vids = useRef<Map<number, HTMLVideoElement>>(new Map());
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  const reduced = useSyncExternalStore(subscribeRM, () => matchMedia(RM).matches, () => false);
  const [active, setActive] = useState(0);
  const [muted, setMuted] = useState(true);
  /** null = default (autoplay unless reduced motion); true/false = the user's choice for this ad. */
  const [userPaused, setUserPaused] = useState<boolean | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [progress, setProgress] = useState(0);
  const [missing, setMissing] = useState<Record<string, boolean>>({});
  const { add, setOpen: openCart } = useCart();
  const [added, setAdded] = useState<string | null>(null);
  const [buffering, setBuffering] = useState(false);
  const [mine, setMine] = useState<Record<string, { likes: number; liked: boolean; saved: boolean }>>({});
  const [reporting, setReporting] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; signIn?: boolean } | null>(null);
  const seen = useRef<Set<string>>(new Set());
  const state = (it: FeedItem) => mine[it.id] ?? (it.real ? { likes: it.real.likes, liked: it.real.liked, saved: it.real.saved } : null);
  const say = (text: string, signIn?: boolean) => { setNotice({ text, signIn }); window.setTimeout(() => setNotice(null), 4000); };
  /** Fire-and-forget analytics. The server counts each visitor once a day, so repeating is harmless. */
  const track = (id: string, kind: "view" | "product_click" | "share", product?: string) => { void fetch(`/api/reels/${id}/event`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, product }), keepalive: true }).catch(() => {}); };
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
    track(it.id, "share");
    try { if (navigator.share) { await navigator.share({ title: it.caption.slice(0, 60) || it.shop.name, url }); return; } await navigator.clipboard.writeText(url); say(t("share.copied")); } catch { /* cancelled */ }
  }
  // Add without opening the cart drawer, so the video keeps playing; a short toast confirms it.
  const addToCart = (id: string) => {
    add(id, 1, { open: false });
    setAdded(id);
    window.setTimeout(() => setAdded((cur) => (cur === id ? null : cur)), 2600);
  };
  const paused = userPaused ?? (reduced || blocked);

  // Called when a reel becomes the one on screen (from the observer, not an effect): count a view once for database-backed reels, and load the next page when the end is near.
  function shown(i: number) {
    const list = itemsRef.current, it = list[i];
    if (it?.real && !seen.current.has(it.id)) { seen.current.add(it.id); track(it.id, "view"); }
    const before = list[list.length - 1]?.real?.publishedAt;
    if (hasMore && !loadingMore && before && i >= list.length - 3) {
      setLoadingMore(true);
      fetch(`/api/reels/feed?before=${encodeURIComponent(before)}&limit=8`).then((r) => r.json()).then((j: { items?: Parameters<typeof toItem>[0][] }) => {
        const add = (j.items ?? []).map(toItem);
        setItems((cur) => [...cur, ...add.filter((a) => !cur.some((c) => c.id === a.id))]);
        if (add.length < 8) setHasMore(false);
      }).catch(() => setHasMore(false)).finally(() => setLoadingMore(false));
    }
  }
  useEffect(() => { if (startId) { const i = first.findIndex((x) => x.id === startId); if (i > 0) box.current?.scrollTo({ top: i * (box.current?.clientHeight ?? 0) }); } }, [startId, first]);

  // Which ad fills the screen.
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting && e.intersectionRatio >= 0.6) {
            const i = Number((e.target as HTMLElement).dataset.i);
            shown(i);
            setActive((cur) => {
              if (cur !== i) { setUserPaused(null); setBlocked(false); setProgress(0); }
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
  }, [items.length]);

  // Play the active ad, pause the rest. Mute is applied as a property (the attribute does not update).
  useEffect(() => {
    vids.current.forEach((v, i) => {
      v.muted = muted;
      if (i === active && !paused) {
        v.play().catch(() => setBlocked(true));
      } else v.pause();
    });
  }, [active, paused, muted, hydrated]);

  const go = useCallback((i: number) => {
    const root = box.current;
    if (!root) return;
    const n = Math.max(0, Math.min(items.length - 1, i));
    root.scrollTo({ top: n * root.clientHeight, behavior: reduced ? "auto" : "smooth" });
  }, [items.length, reduced]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("a, button:not([data-tap])")) return;
    if (e.key === "ArrowDown" || e.key === "PageDown" || e.key === "j") { e.preventDefault(); go(active + 1); }
    else if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "k") { e.preventDefault(); go(active - 1); }
    else if (e.key === " ") { e.preventDefault(); setUserPaused(!paused); }
    else if (e.key === "m") setMuted((m) => !m);
  };

  return (
    <div className="relative md:flex md:justify-center">
      <div
        ref={box}
        tabIndex={0}
        onKeyDown={onKey}
        role="region"
        aria-roledescription="carousel"
        aria-label={t("samples.feed")}
        className="fixed inset-0 z-[35] snap-y snap-mandatory overflow-y-auto overscroll-y-contain bg-black text-white outline-none no-scrollbar md:static md:z-auto md:aspect-[9/16] md:h-[calc(100dvh-9rem)] md:max-h-[860px] md:rounded-2xl md:focus-visible:ring-4 md:focus-visible:ring-fg/20"
      >
        {items.map((it, i) => {
          const near = hydrated && (i === active || i === active + 1) && !missing[it.id];
          const isActive = i === active;
          const p = it.products[0], st = state(it);
          return (
            <section
              key={it.id}
              data-i={i}
              aria-roledescription="slide"
              aria-label={t("samples.slide", { i: i + 1, n: items.length, shop: it.shop.name })}
              className="relative h-full w-full snap-start snap-always overflow-hidden"
            >
              {/* Poster: always rendered underneath; the first one is the LCP image. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={it.poster} alt="" width={540} height={960} loading={i === 0 ? "eager" : "lazy"} fetchPriority={i === 0 ? "high" : undefined} decoding={i === 0 ? "sync" : "async"} className="absolute inset-0 h-full w-full object-cover" />
              {near && (
                <video
                  ref={(el) => { if (el) vids.current.set(i, el); else vids.current.delete(i); }}
                  src={it.video}
                  poster={it.poster}
                  muted
                  loop
                  playsInline
                  preload="auto"
                  aria-label={it.caption}
                  onTimeUpdate={isActive ? (e) => setProgress(e.currentTarget.currentTime / (e.currentTarget.duration || it.durationSec)) : undefined}
                  onError={() => setMissing((m) => ({ ...m, [it.id]: true }))}
                  onWaiting={isActive ? () => setBuffering(true) : undefined}
                  onStalled={isActive ? () => setBuffering(true) : undefined}
                  onPlaying={isActive ? () => setBuffering(false) : undefined}
                  onCanPlay={isActive ? () => setBuffering(false) : undefined}
                  className="absolute inset-0 h-full w-full object-cover"
                />
              )}
              {/* Tap anywhere on the video to pause / play. */}
              <button
                type="button"
                data-tap
                onClick={() => isActive && setUserPaused(!paused)}
                aria-label={paused ? t("samples.play") : t("samples.pause")}
                className="absolute inset-0 z-10 cursor-pointer"
              />
              {isActive && buffering && !paused && (
                <span role="status" className="pointer-events-none absolute left-1/2 top-1/2 z-20 grid size-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/45 backdrop-blur-sm"><Loader2 className="size-7 animate-spin" aria-hidden /><span className="sr-only">{t("reels.buffering")}</span></span>
              )}
              {isActive && paused && (
                <span className="pointer-events-none absolute left-1/2 top-1/2 z-20 grid size-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/45 backdrop-blur-sm" aria-hidden>
                  <Play className="ml-1 size-7 fill-white" />
                </span>
              )}
              {/* Progress */}
              <div className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 bg-white/25" aria-hidden>
                <div className="h-full bg-white transition-[width] duration-200 ease-linear" style={{ width: isActive ? `${Math.min(100, progress * 100)}%` : "0%" }} />
              </div>
              {missing[it.id] && <p className="absolute inset-x-4 top-16 z-20 rounded-lg bg-black/60 px-3 py-2 text-xs">{t("samples.unavailable")}</p>}

              {/* Overlay */}
              <div className="pointer-events-none absolute inset-0 z-20 bg-gradient-to-t from-black/75 via-black/10 to-black/30" aria-hidden />
              <div className="absolute inset-x-0 top-0 z-30 flex items-center justify-between px-4 pt-[max(1rem,env(safe-area-inset-top))] md:hidden">
                <span className="text-base font-semibold tracking-tight">{t("samples.title")}</span>
              </div>
              <div className="absolute inset-x-0 bottom-0 z-30 flex items-end gap-3 px-4 pb-[calc(4.75rem+env(safe-area-inset-bottom))] md:pb-5">
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="flex items-center gap-2">
                    <Link href={`/store/${it.shop.id}`} className="flex min-w-0 items-center gap-2 text-sm font-semibold hover:underline">
                      <span className="grid size-8 shrink-0 place-items-center rounded-full border border-white/60 bg-sun text-sm font-bold text-sun-fg" style={it.shop.hue !== undefined ? { background: `hsl(${it.shop.hue} 70% 90%)` } : undefined} aria-hidden>{it.shop.emoji ?? it.shop.name.charAt(0)}</span>
                      <span className="truncate">{it.shop.name}</span>
                    </Link>
                    {!it.real && <span className="rounded border border-white/50 px-1.5 text-[10px] font-medium uppercase tracking-wide text-white/85">{t("samples.ad")}</span>}
                  </div>
                  <p className="line-clamp-3 text-sm leading-snug text-white/95 [text-shadow:0_1px_2px_rgb(0_0_0/0.5)]">{it.caption}</p>
                  <Link href={`/product/${p.id}`} onClick={() => it.real && track(it.id, "product_click", p.id)} className="flex items-center gap-3 rounded-xl bg-white/12 p-2 pr-3 backdrop-blur-md transition hover:bg-white/20">
                    <span className="size-11 shrink-0 overflow-hidden rounded-lg bg-white/10"><ProductArt src={p.image} alt="" sizes="44px" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{p.title}</span>
                      <span className="block text-sm tabular-nums text-white/80">{p.price}</span>
                    </span>
                    <span className="shrink-0 rounded-lg bg-white px-3 py-2 text-sm font-semibold text-black">{t("samples.viewProduct")}</span>
                  </Link>
                  {it.products.length > 1 && (
                    <ul aria-label={t("reels.moreProducts")} className="no-scrollbar flex gap-2 overflow-x-auto">
                      {it.products.slice(1).map((x) => (
                        <li key={x.id} className="shrink-0"><Link href={`/product/${x.id}`} onClick={() => it.real && track(it.id, "product_click", x.id)} className="flex items-center gap-2 rounded-lg bg-white/12 p-1.5 pr-3 text-xs backdrop-blur-md hover:bg-white/20"><span className="size-8 shrink-0 overflow-hidden rounded-md bg-white/10"><ProductArt src={x.image} alt="" sizes="32px" /></span><span className="max-w-32 truncate">{x.title}</span><span className="tabular-nums text-white/80">{x.price}</span></Link></li>))}
                    </ul>)}
                </div>
                <div className="flex shrink-0 flex-col items-center gap-3 pb-1">
                  {st ? (<>
                    <button type="button" onClick={() => toggle(it, "like")} aria-pressed={st.liked} aria-label={st.liked ? t("reels.liked") : t("reels.like")} className="flex flex-col items-center gap-0.5">
                      <span className={`grid size-11 place-items-center rounded-full backdrop-blur-md transition active:scale-95 ${st.liked ? "bg-pop text-pop-fg" : "bg-white/15 hover:bg-white/25"}`}><Heart className={`size-5 ${st.liked ? "fill-current" : ""}`} aria-hidden /></span>
                      <span className="text-xs tabular-nums">{st.likes}</span>
                    </button>
                    <button type="button" onClick={() => toggle(it, "save")} aria-pressed={st.saved} aria-label={st.saved ? t("reels.saved") : t("reels.save")} className={`grid size-11 place-items-center rounded-full backdrop-blur-md transition active:scale-95 ${st.saved ? "bg-sun text-sun-fg" : "bg-white/15 hover:bg-white/25"}`}><Bookmark className={`size-5 ${st.saved ? "fill-current" : ""}`} aria-hidden /></button>
                  </>) : <HeartButton id={p.id} title={p.title} className="size-11" />}
                  <button
                    type="button"
                    onClick={() => addToCart(p.id)}
                    disabled={p.stock < 1}
                    aria-label={p.stock < 1 ? t("samples.soldOut") : `${t("samples.addToCart")}: ${p.title}`}
                    className="grid size-11 place-items-center rounded-full bg-white text-black shadow-sm transition hover:scale-105 active:scale-95 disabled:opacity-40"
                  >
                    {added === p.id ? <Check className="size-5" /> : <ShoppingBag className="size-5" />}
                  </button>
                  {st ? <button type="button" onClick={() => shareReel(it)} aria-label={t("reels.shareReel")} className="grid size-11 place-items-center rounded-full bg-white/15 backdrop-blur-md transition hover:bg-white/25"><ShareIcon /></button> : <ShareButton path={`/product/${p.id}`} title={p.title} variant="overlay" />}
                  {st && <button type="button" onClick={() => setReporting(it.id)} aria-label={t("reels.report")} className="grid size-9 place-items-center rounded-full bg-white/10 backdrop-blur-md transition hover:bg-white/25"><Flag className="size-4" aria-hidden /></button>}
                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    aria-pressed={!muted}
                    aria-label={muted ? t("samples.soundOn") : t("samples.soundOff")}
                    className="grid size-11 place-items-center rounded-full bg-white/15 backdrop-blur-md transition hover:bg-white/25"
                  >
                    {muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
                  </button>
                  {isActive && (
                    <button type="button" onClick={() => setUserPaused(!paused)} aria-label={paused ? t("samples.play") : t("samples.pause")} className="hidden size-11 place-items-center rounded-full bg-white/15 backdrop-blur-md transition hover:bg-white/25 md:grid">
                      {paused ? <Play className="size-5" /> : <Pause className="size-5" />}
                    </button>
                  )}
                </div>
              </div>
            </section>
          );
        })}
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
          <span>{notice.text}</span>{notice.signIn && <Link href={`/login?next=${encodeURIComponent("/reels")}`} className="font-semibold underline underline-offset-4">Sign in</Link>}
        </div>)}
      {added && (
        <div role="status" className="pop fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[45] mx-auto flex max-w-sm items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 text-sm text-black shadow-xl md:bottom-6">
          <span className="flex items-center gap-2 font-medium"><Check className="size-4" aria-hidden /> {t("samples.added")}</span>
          <button type="button" onClick={() => openCart(true)} className="font-semibold underline underline-offset-4">{t("samples.viewCart")}</button>
        </div>
      )}
      {/* Desktop: previous / next */}
      <div className="hidden flex-col justify-center gap-3 pl-4 md:flex">
        <button type="button" onClick={() => go(active - 1)} disabled={active === 0} aria-label={t("samples.prev")} className="grid size-11 place-items-center rounded-full border border-line bg-surface transition hover:bg-surface2 disabled:opacity-40"><ChevronUp className="size-5" /></button>
        <button type="button" onClick={() => go(active + 1)} disabled={active >= items.length - 1} aria-label={t("samples.next")} className="grid size-11 place-items-center rounded-full border border-line bg-surface transition hover:bg-surface2 disabled:opacity-40"><ChevronDown className="size-5" /></button>
      </div>
    </div>
  );
}
