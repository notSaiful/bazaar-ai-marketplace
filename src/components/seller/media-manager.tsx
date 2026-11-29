"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { assignMediaVariantAction, orderMediaAction, removeMediaAction } from "@/app/seller/products/editor-actions";
import { btn, inputCls } from "@/components/ui";
import { cn } from "@/lib/utils";

interface M { id: string; alt: string | null; variant_id: string | null }
interface Up { name: string; preview: string; state: "uploading" | "done" | "error"; error?: string }

export function MediaManager({ product, media, variants, canEdit }: { product: string; media: M[]; variants: { id: string; label: string }[]; canEdit: boolean }) {
  const router = useRouter(); const [pending, start] = useTransition(); const input = useRef<HTMLInputElement>(null);
  const [ups, setUps] = useState<Up[]>([]); const [over, setOver] = useState(false); const [err, setErr] = useState("");
  // When the saved list changes (the upload landed), finished previews are replaced by the real photos at once: no doubled tile.
  const [seen, setSeen] = useState(media.length);
  if (seen !== media.length) { setSeen(media.length); setUps((u) => u.filter((x) => x.state === "error")); }

  async function upload(files: File[]) {
    setErr("");
    const next = files.slice(0, 12).map((f) => ({ name: f.name, preview: URL.createObjectURL(f), state: "uploading" as const }));
    setUps((u) => [...u, ...next]);
    for (const [i, f] of files.slice(0, 12).entries()) {
      const fd = new FormData(); fd.set("product", product); fd.set("file", f);
      try {
        const r = await fetch("/api/seller/media", { method: "POST", body: fd });
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        setUps((u) => u.map((x) => (x.preview === next[i].preview ? r.ok ? { ...x, state: "done" } : { ...x, state: "error", error: j.error ?? "Upload failed." } : x)));
      } catch { setUps((u) => u.map((x) => (x.preview === next[i].preview ? { ...x, state: "error", error: "The connection dropped. Try again." } : x))); }
    }
    router.refresh();
    setTimeout(() => setUps((u) => u.filter((x) => x.state === "error")), 1500);
  }
  const move = (i: number, d: -1 | 1) => { const ids = media.map((m) => m.id); const j = i + d; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; start(async () => { await orderMediaAction(product, ids); router.refresh(); }); };
  const remove = (id: string) => start(async () => { const fd = new FormData(); fd.set("media", id); fd.set("product", product); const r = await removeMediaAction(fd); if (!r.ok) setErr(r.error); router.refresh(); });
  const assign = (id: string, v: string) => start(async () => { const r = await assignMediaVariantAction(product, id, v || null); if (!r.ok) setErr(r.error); router.refresh(); });

  return (
    <section id="photos" className="scroll-mt-24 space-y-4 rounded-xl border border-line bg-surface p-5 sm:p-6" aria-busy={pending}>
      <header><h2 className="text-base font-semibold">Photos</h2><p className="text-sm text-muted">The first photo is the cover. Use clear, well-lit pictures on a plain background. JPEG, PNG, WebP or GIF, up to 4 MB each, 12 per product.</p></header>
      {err && <p role="alert" className="rounded-lg bg-bad/10 px-3 py-2 text-sm text-bad">{err}</p>}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {media.map((m, i) => (
          <li key={m.id} className="group space-y-2 rounded-xl border border-line p-2">
            <div className="relative aspect-square overflow-hidden rounded-lg bg-surface2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/product-media/${m.id}`} alt={m.alt || `Product photo ${i + 1}`} className="size-full object-cover" loading="lazy" />
              {i === 0 && <span className="absolute left-2 top-2 rounded-full bg-fg/80 px-2 py-0.5 text-[11px] font-medium text-bg">Cover</span>}
            </div>
            {canEdit && (<>
              {variants.length > 0 && <label className="block text-xs text-muted">Shown for<select value={m.variant_id ?? ""} onChange={(e) => assign(m.id, e.target.value)} className={cn(inputCls, "mt-1 h-8 text-xs")}><option value="">All variants</option>{variants.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select></label>}
              <div className="flex items-center justify-between gap-1">
                <span className="flex gap-1"><button type="button" onClick={() => move(i, -1)} disabled={i === 0 || pending} aria-label={`Move photo ${i + 1} earlier`} className={btn("outline", "sm")}>←</button><button type="button" onClick={() => move(i, 1)} disabled={i === media.length - 1 || pending} aria-label={`Move photo ${i + 1} later`} className={btn("outline", "sm")}>→</button></span>
                <button type="button" onClick={() => remove(m.id)} disabled={pending} aria-label={`Remove photo ${i + 1}`} className={btn("ghost", "sm")}>Remove</button>
              </div></>)}
          </li>))}
        {ups.map((u) => (
          <li key={u.preview} className="space-y-2 rounded-xl border border-dashed border-line p-2">
            <div className="relative aspect-square overflow-hidden rounded-lg bg-surface2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u.preview} alt="" className={cn("size-full object-cover transition", u.state === "uploading" && "opacity-50")} />
              {u.state === "uploading" && <span role="status" className="absolute inset-0 grid place-items-center text-xs font-medium">Uploading…</span>}
            </div>
            <p className={cn("truncate text-xs", u.state === "error" ? "text-bad" : "text-muted")} role={u.state === "error" ? "alert" : undefined}>{u.state === "error" ? `${u.name}: ${u.error}` : u.state === "done" ? "Uploaded" : u.name}</p>
          </li>))}
      </ul>
      {canEdit && media.length < 12 && (
        <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); const f = Array.from(e.dataTransfer.files).filter((x) => x.type.startsWith("image/")); if (f.length) void upload(f); }}
          className={cn("flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition", over ? "border-accent bg-accent/5" : "border-line")}>
          <p className="text-sm font-medium">{media.length ? "Add more photos" : "Add your first photo"}</p>
          <p className="text-xs text-muted">Drag pictures here, or choose from your device</p>
          <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple className="sr-only" id="photo-input" onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) void upload(f); }} />
          <label htmlFor="photo-input" className={cn(btn("outline"), "cursor-pointer")}>Choose photos</label>
        </div>)}
    </section>
  );
}
