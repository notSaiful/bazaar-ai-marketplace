"use client";
import { useActionState, useState } from "react";
import { Star } from "lucide-react";
import { submitRealReviewAction, type RealReviewState } from "@/app/product/[id]/actions";
import { btn, inputCls } from "./ui";
import { cn } from "@/lib/utils";

export function RealReviewForm({ productId }: { productId: string }) {
  const [state, action, pending] = useActionState<RealReviewState, FormData>(submitRealReviewAction, {});
  const [stars, setStars] = useState(0);
  return (
    <form action={action} className="space-y-4 rounded-xl border border-line bg-surface p-5" aria-labelledby="write-review">
      <h3 id="write-review" className="text-base font-semibold">Write a review</h3>
      <p className="text-xs text-muted">Only customers who bought this product can review it.</p>
      <input type="hidden" name="productId" value={productId} />
      <input type="hidden" name="stars" value={stars || ""} />
      <div role="radiogroup" aria-label="Rating" className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} star${n === 1 ? "" : "s"}`} onClick={() => setStars(n)} className="rounded p-1 focus-visible:outline-2">
            <Star className={cn("size-6", n <= stars ? "fill-current text-fg" : "text-line")} />
          </button>))}
      </div>
      <textarea name="body" required minLength={10} maxLength={600} rows={4} placeholder="What did you think of it?" className={cn(inputCls, "h-auto py-2")} aria-label="Your review" />
      {state.error && <p role="alert" className="rounded-lg bg-bad/10 px-3 py-2 text-sm text-bad">{state.error}</p>}
      {state.ok && <p role="status" className="rounded-lg bg-ok/10 px-3 py-2 text-sm text-ok">{state.ok}</p>}
      <button disabled={pending} className={cn(btn("primary", "lg"), "w-full sm:w-auto")}>{pending ? "Posting…" : "Post review"}</button>
    </form>
  );
}
