import { cn } from "@/lib/utils";

/** A product picture from our own media route (sized by the seller), or a neutral placeholder. Next image optimisation is not needed here. */
export function Thumb({ src, className }: { src: string | null | undefined; className?: string }) {
  if (!src) return <span className={cn("grid place-items-center rounded-lg bg-surface2 text-lg", className)} aria-hidden>🖼️</span>;
  return (
    <span className={cn("block overflow-hidden rounded-lg bg-surface2", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" className="size-full object-cover" loading="lazy" />
    </span>
  );
}
