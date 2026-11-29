import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { readMedia } from "@/modules/reels/pg";

export const dynamic = "force-dynamic";

/** Reel video and cover bytes with HTTP Range support (Safari needs it). Published reels are public; drafts and reviews are visible only to the shop's team and administrators (database RLS). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params; const pool = getPool();
  const nf = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  if (!pool) return nf();
  const a = await getAuth();
  const rg = req.headers.get("range"), m = rg && /^bytes=(\d*)-(\d*)$/.exec(rg.trim());
  let range: { start: number; end: number } | undefined;
  if (m) {
    if (m[1] === "" && m[2] === "") return new Response(null, { status: 416 });
    range = { start: m[1] === "" ? -1 : Number(m[1]), end: m[2] === "" ? Number.MAX_SAFE_INTEGER : Number(m[2]) };
  }
  // Suffix ranges (bytes=-N) need the size first; resolve them after a header read.
  let r = await readMedia(pool, a.claims, id, range && range.start >= 0 ? range : undefined);
  if (!r) return nf();
  if (range && range.start < 0) r = await readMedia(pool, a.claims, id, { start: Math.max(0, r.size - range.end), end: r.size - 1 });
  if (!r) return nf();
  const base = {
    "Content-Type": r.mime, "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline",
    "Cache-Control": r.pub ? "public, max-age=3600" : "private, no-store",
  };
  if (r.invalid) return new Response(null, { status: 416, headers: { ...base, "Content-Range": `bytes */${r.size}` } });
  const body = new Uint8Array(r.bytes);
  if (range) return new Response(body, { status: 206, headers: { ...base, "Content-Range": `bytes ${r.start}-${r.end}/${r.size}`, "Content-Length": String(body.length) } });
  return new Response(body, { status: 200, headers: { ...base, "Content-Length": String(body.length) } });
}
