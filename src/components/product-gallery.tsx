"use client";
import { useState } from "react";
import { AnimatePresence, LazyMotion, domAnimation, m, useReducedMotion } from "motion/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { ZoomableImage } from "./zoomable-image";
import { cn } from "@/lib/utils";

/**
 * The product's photographs: one large frame with a quiet crossfade (none under prefers-reduced-motion), arrow buttons and keys, a counter,
 * and a strip of thumbnails. Tapping the large photo opens the existing zoom view.
 */
export function ProductGallery({ images, alt, title }: { images: string[]; alt: string; title: string }) {
  const [i, setI] = useState(0); const reduce = useReducedMotion();
  const go = (d: number) => setI((n) => (n + d + images.length) % images.length);
  return (
    <div className="space-y-3" onKeyDown={(e) => { if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); }}>
      <div className="relative aspect-[4/5] overflow-hidden rounded-lg bg-surface2 ring-1 ring-inset ring-line/60">
        <LazyMotion features={domAnimation}>
          <AnimatePresence initial={false}>
            <m.img key={images[i]} src={images[i]} alt={`${alt}, photo ${i + 1} of ${images.length}`} initial={{ opacity: 0, scale: reduce ? 1 : 1.025 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : 0.4, ease: [0.22, 1, 0.36, 1] }} className="absolute inset-0 size-full object-cover" />
          </AnimatePresence>
        </LazyMotion>
        <ZoomableImage src={images[i]} title={title} />
        {images.length > 1 && (<>
          <button type="button" onClick={() => go(-1)} aria-label="Previous photo" className="absolute left-3 top-1/2 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-surface/90 shadow-sm backdrop-blur transition hover:bg-surface"><ChevronLeft className="size-5" aria-hidden /></button>
          <button type="button" onClick={() => go(1)} aria-label="Next photo" className="absolute right-3 top-1/2 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-surface/90 shadow-sm backdrop-blur transition hover:bg-surface"><ChevronRight className="size-5" aria-hidden /></button>
          <span className="absolute bottom-3 left-3 z-10 rounded-sm bg-surface/90 px-2 py-0.5 text-xs tabular-nums backdrop-blur" aria-live="polite">{i + 1} / {images.length}</span>
        </>)}
      </div>
      {images.length > 1 && (
        <ul className="no-scrollbar flex gap-2 overflow-x-auto" aria-label="Photos">
          {images.map((src, n) => (
            <li key={src}><button type="button" onClick={() => setI(n)} aria-label={`Show photo ${n + 1}`} aria-current={n === i} className={cn("block size-16 shrink-0 overflow-hidden rounded-md ring-2 ring-offset-2 ring-offset-bg transition", n === i ? "ring-fg" : "opacity-70 ring-transparent hover:opacity-100")}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="" loading="lazy" className="size-full object-cover" /></button></li>))}
        </ul>)}
    </div>
  );
}
