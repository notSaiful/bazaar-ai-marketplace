"use client";
import { useActionState, useEffect, useState } from "react";
import { Loader2, RotateCcw, UploadCloud } from "lucide-react";
import { btn, inputCls } from "@/components/ui";
import { cn } from "@/lib/utils";
import { saveReelAction, type SaveState } from "@/app/seller/reels/actions";

interface Props {
  shop: string;
  reel?: { id: string; title: string; caption: string; status: string; video: string | null; poster: string | null; products: string[]; categories: string[]; durationSec: number | null; reviewNote: string | null };
  products: { id: string; title: string; status: string }[];
  categories: { slug: string; name: string }[];
  limits: { maxMb: number; minSec: number; maxSec: number; maxCaption: number };
  /** Editing a published or approved reel's content sends it back to review; say so before the seller saves. */
  warnReview: boolean;
}
type Up = { state: "idle" | "uploading" | "done" | "error"; pct: number; error?: string };

/** Capture a cover frame from the chosen video in the browser (no server work). Returns null if the browser cannot decode it. */
async function frameFrom(file: File): Promise<Blob | null> {
  return new Promise((resolve) => {
    const v = document.createElement("video"), url = URL.createObjectURL(file);
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
    const done = (b: Blob | null) => { URL.revokeObjectURL(url); resolve(b); };
    v.onerror = () => done(null);
    v.onloadeddata = () => { v.currentTime = Math.min(1, (v.duration || 2) / 3); };
    v.onseeked = () => {
      const c = document.createElement("canvas"), r = Math.min(1, 540 / Math.max(v.videoWidth, 1)); c.width = Math.round(v.videoWidth * r); c.height = Math.round(v.videoHeight * r);
      c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
      c.toBlob((b) => done(b && b.size <= 300 * 1024 ? b : null), "image/jpeg", 0.7);
    };
  });
}

export function ReelEditor({ shop, reel, products, categories, limits, warnReview }: Props) {
  const [state, action, pending] = useActionState<SaveState, FormData>(saveReelAction, {});
  const [video, setVideo] = useState<string | null>(reel?.video ?? null);
  const [videoId, setVideoId] = useState<string>(reel?.video ? reel.video.split("/").pop()! : "");
  const [posterId, setPosterId] = useState<string>(reel?.poster ? reel.poster.split("/").pop()! : "");
  const [poster, setPoster] = useState<string | null>(reel?.poster ?? null);
  const [up, setUp] = useState<Up>({ state: reel?.video ? "done" : "idle", pct: 0 });
  const [warnings, setWarnings] = useState<string[]>([]);
  const [caption, setCaption] = useState(reel?.caption ?? "");
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  useEffect(() => () => { if (localUrl) URL.revokeObjectURL(localUrl); }, [localUrl]);

  function upload(file: File) {
    setLastFile(file);
    if (file.size > limits.maxMb * 1024 * 1024) { setUp({ state: "error", pct: 0, error: `That video is over ${limits.maxMb} MB. Compress or trim it.` }); return; }
    setUp({ state: "uploading", pct: 0 }); setWarnings([]);
    setLocalUrl(URL.createObjectURL(file));
    void (async () => {
      const cover = await frameFrom(file);
      const fd = new FormData(); fd.set("shop", shop); fd.set("video", file); if (cover) fd.set("poster", new File([cover], "cover.jpg", { type: "image/jpeg" }));
      const xhr = new XMLHttpRequest(); xhr.open("POST", "/api/seller/reels/upload");
      xhr.upload.onprogress = (e) => e.lengthComputable && setUp({ state: "uploading", pct: Math.round((e.loaded / e.total) * 100) });
      xhr.onerror = () => setUp({ state: "error", pct: 0, error: "The connection dropped. Check your network and retry." });
      xhr.onload = () => {
        let j: { error?: string; videoId?: string; posterId?: string; warnings?: string[] } = {};
        try { j = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
        if (xhr.status >= 200 && xhr.status < 300 && j.videoId) {
          setVideoId(j.videoId); setVideo(`/api/reels/media/${j.videoId}`); if (j.posterId) { setPosterId(j.posterId); setPoster(`/api/reels/media/${j.posterId}`); } else { setPosterId(""); setPoster(null); }
          setWarnings(j.warnings ?? []); setUp({ state: "done", pct: 100 });
        } else setUp({ state: "error", pct: 0, error: j.error ?? "The upload failed. Please retry." });
      };
      xhr.send(fd);
    })();
  }

  const f = state.fields ?? {};
  const chosen = new Set(reel?.products ?? []);
  const err = (k: string) => f[k] && <p role="alert" className="mt-1 text-xs text-bad">{f[k]}</p>;
  return (
    <form action={action} className="grid gap-8 lg:grid-cols-[minmax(0,320px)_1fr]">
      <input type="hidden" name="reel" value={reel?.id ?? ""} /><input type="hidden" name="video" value={videoId} /><input type="hidden" name="poster" value={posterId} />
      <section aria-labelledby="vid-h" className="space-y-3">
        <h2 id="vid-h" className="font-display text-2xl">Video</h2>
        <div className="relative mx-auto aspect-[9/16] w-full max-w-[300px] overflow-hidden rounded-xl border-2 border-ink bg-ink text-white">
          {(localUrl ?? video) ? <video key={localUrl ?? video} src={localUrl ?? video ?? undefined} poster={poster ?? undefined} controls playsInline muted className="size-full object-cover" aria-label="Preview of your reel" />
            : <label htmlFor="reel-file" className="grid size-full cursor-pointer place-items-center p-6 text-center text-sm"><span><UploadCloud className="mx-auto mb-2 size-8" aria-hidden />Choose a vertical video<br /><span className="text-white/75">MP4 or MOV, {limits.minSec} to {limits.maxSec} seconds, up to {limits.maxMb} MB</span></span></label>}
          {up.state === "uploading" && <div className="absolute inset-x-0 bottom-0 bg-black/70 p-3 text-xs" role="status"><div className="mb-1 flex justify-between"><span>Uploading…</span><span className="tabular-nums">{up.pct}%</span></div><div className="h-1.5 rounded-full bg-white/25"><div className="h-full rounded-full bg-sun" style={{ width: `${up.pct}%` }} /></div></div>}
        </div>
        <input id="reel-file" type="file" accept="video/mp4,video/quicktime" className="sr-only" onChange={(e) => { const x = e.target.files?.[0]; if (x) upload(x); }} />
        <div className="flex flex-wrap items-center justify-center gap-2">
          <label htmlFor="reel-file" className={cn(btn("outline", "sm"), "cursor-pointer")}>{video ? "Replace video" : "Choose video"}</label>
          {up.state === "error" && lastFile && <button type="button" onClick={() => upload(lastFile)} className={btn("outline", "sm")}><RotateCcw className="size-3.5" aria-hidden /> Retry</button>}
        </div>
        {up.state === "error" && <p role="alert" className="text-center text-sm text-bad">{up.error}</p>}
        {up.state === "done" && <p role="status" className="text-center text-sm text-ok">Uploaded and checked. It is not live yet.</p>}
        {warnings.map((w) => <p key={w} className="rounded-lg bg-surface2 px-3 py-2 text-xs">{w}</p>)}
        {err("video")}{err("poster")}
      </section>

      <section className="space-y-6">
        {reel?.reviewNote && <p className="rounded-xl border-2 border-ink bg-sun px-4 py-3 text-sm font-semibold text-sun-fg">Moderator note: {reel.reviewNote}</p>}
        {warnReview && <p role="note" className="rounded-xl border border-line bg-surface2 px-4 py-3 text-sm">This reel is approved or live. Changing its video, title, caption or tagged products sends it back to review and takes it off the feed until it is approved again.</p>}
        {state.error && !state.fields && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{state.error}</p>}
        <div>
          <label htmlFor="title" className="mb-1 block text-sm font-semibold">Title</label>
          <input id="title" name="title" required minLength={3} maxLength={80} defaultValue={reel?.title} aria-invalid={!!f.title} className={inputCls} />{err("title")}
        </div>
        <div>
          <label htmlFor="caption" className="mb-1 block text-sm font-semibold">Caption</label>
          <textarea id="caption" name="caption" rows={4} maxLength={limits.maxCaption} value={caption} onChange={(e) => setCaption(e.target.value)} aria-invalid={!!f.caption} className={cn(inputCls, "h-auto py-2")} />
          <p className="mt-1 text-xs text-muted tabular-nums">{caption.length} / {limits.maxCaption}. No web addresses: tag products instead.</p>{err("caption")}
        </div>
        <fieldset>
          <legend className="mb-1 text-sm font-semibold">Tag your products <span className="font-normal text-muted">(1 to 6, so shoppers can buy from the video)</span></legend>
          {products.length === 0 ? <p className="text-sm text-muted">You have no products yet. Add one first.</p> : (
            <ul className="grid max-h-64 gap-1 overflow-y-auto rounded-xl border border-line p-2 sm:grid-cols-2">
              {products.map((p) => <li key={p.id}><label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm hover:bg-surface2"><input type="checkbox" name="products" value={p.id} defaultChecked={chosen.has(p.id)} className="size-4 accent-[var(--accent)]" /><span className="truncate">{p.title}</span>{p.status !== "live" && <span className="shrink-0 rounded-full bg-surface2 px-1.5 text-[11px] text-muted">{p.status === "draft" ? "draft" : "in review"}</span>}</label></li>)}
            </ul>)}
          <p className="mt-1 text-xs text-muted">A reel only appears to shoppers while at least one tagged product is live.</p>{err("products")}
        </fieldset>
        <fieldset>
          <legend className="mb-1 text-sm font-semibold">Categories <span className="font-normal text-muted">(optional)</span></legend>
          <div className="flex flex-wrap gap-2">{categories.map((c) => <label key={c.slug} className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-full border border-line px-3 text-sm has-[:checked]:border-ink has-[:checked]:bg-sun has-[:checked]:font-semibold has-[:checked]:text-sun-fg"><input type="checkbox" name="categories" value={c.slug} defaultChecked={reel?.categories.includes(c.slug)} className="sr-only" />{c.name}</label>)}</div>{err("categories")}
        </fieldset>
        <div className="flex flex-wrap gap-3 border-t border-line pt-5">
          <button name="intent" value="submit" disabled={pending || up.state === "uploading" || !videoId} className={btn("primary", "lg")}>{pending && <Loader2 className="size-4 animate-spin" aria-hidden />} Save and submit for review</button>
          <button name="intent" value="draft" disabled={pending || up.state === "uploading"} className={btn("outline", "lg")}>Save draft</button>
        </div>
        {!videoId && <p className="text-xs text-muted">Choose a video to enable submitting. You can still save a draft.</p>}
      </section>
    </form>
  );
}
