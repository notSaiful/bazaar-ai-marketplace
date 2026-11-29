import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { sameOrigin } from "@/lib/same-origin";
import { checkPoster, checkVideo, MAX_POSTER_BYTES, MAX_VIDEO_BYTES } from "@/lib/video";
import { addMediaRow } from "@/modules/reels/pg";

export const dynamic = "force-dynamic";
export const maxDuration = 30;
const WHY: Record<string, string> = {
  type: "That file is not an MP4 or MOV video.", unreadable: "That video could not be read. Export it again as MP4 (H.264).", no_video: "That file has no video track.",
  too_short: "Reels must be at least 3 seconds long.", too_long: "Reels can be at most 60 seconds long.", too_big: "That video is over 4 MB. Compress it or trim it.", empty: "That file is empty.",
};

/**
 * Seller uploads a reel's video (and optionally a cover). Everything the browser sends is untrusted: the container, duration and size are read from the bytes here,
 * the database checks them again and checks that the caller is an owner or manager of the shop. Nothing is published by uploading.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-site request refused" }, { status: 403 });
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_VIDEO_BYTES + MAX_POSTER_BYTES + 64 * 1024) return NextResponse.json({ error: WHY.too_big }, { status: 413 });
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "That upload could not be read." }, { status: 400 });
  const shop = String(form.get("shop") ?? ""), video = form.get("video"), poster = form.get("poster");
  const out: { videoId?: string; posterId?: string; durationSec?: number; width?: number; height?: number; warnings: string[] } = { warnings: [] };
  if (video instanceof File && video.size > 0) {
    if (video.size > MAX_VIDEO_BYTES) return NextResponse.json({ error: WHY.too_big }, { status: 413 });
    const bytes = new Uint8Array(await video.arrayBuffer());
    const c = checkVideo(bytes, video.type);
    if (!c.ok) return NextResponse.json({ error: WHY[c.code] ?? "That video is not supported." }, { status: 422 });
    const r = await addMediaRow(pool, a.claims, shop, "video", c.mime, Buffer.from(bytes), { durationSec: c.durationSec, width: c.width, height: c.height });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 422 });
    out.videoId = r.value; out.durationSec = c.durationSec; out.width = c.width; out.height = c.height;
    if (c.width && c.height && c.height < c.width * 1.2) out.warnings.push("This video is not vertical. Shoppers will see black bars; 9:16 (1080 × 1920) looks best.");
    out.warnings.push("The video plays exactly as uploaded: Bazaar does not re-encode it. Keep it under 4 MB (about 15 to 20 seconds at phone quality).");
  }
  if (poster instanceof File && poster.size > 0) {
    const pb = new Uint8Array(await poster.arrayBuffer()); const pc = checkPoster(pb);
    if (!pc.ok) return NextResponse.json({ error: "The cover must be a JPEG, PNG or WebP image under 300 KB." }, { status: 422 });
    const r = await addMediaRow(pool, a.claims, shop, "poster", pc.mime, Buffer.from(pb));
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 422 });
    out.posterId = r.value;
  }
  if (!out.videoId && !out.posterId) return NextResponse.json({ error: "Choose a video." }, { status: 400 });
  return NextResponse.json(out);
}
