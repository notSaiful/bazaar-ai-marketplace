import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/session";
import { getPool } from "@/lib/pg";
import { addMedia } from "@/modules/seller-catalogue/pg";

export const dynamic = "force-dynamic";
const MAX = 4 * 1024 * 1024;   // the database allows 5 MB; the platform's request limit is the tighter bound

/** One picture per request (so progress and errors are per file). The database checks the shop, the role and the real file signature. */
export async function POST(req: Request) {
  const a = await getAuth(); const pool = getPool();
  if (!a.user || !a.claims || !pool) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  let form: FormData; try { form = await req.formData(); } catch { return NextResponse.json({ error: "That upload could not be read." }, { status: 400 }); }
  const product = String(form.get("product") ?? ""), file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a picture." }, { status: 400 });
  if (file.size > MAX) return NextResponse.json({ error: "That picture is over 4 MB. Choose a smaller one." }, { status: 413 });
  const r = await addMedia(pool, a.claims, product, Buffer.from(await file.arrayBuffer()), String(form.get("alt") ?? "") || undefined);
  return r.ok ? NextResponse.json({ id: r.value }) : NextResponse.json({ error: r.error }, { status: 422 });
}
