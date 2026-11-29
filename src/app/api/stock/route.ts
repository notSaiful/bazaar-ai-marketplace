import { NextResponse } from "next/server";
import { getCatalogue } from "@/modules/catalogue";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const ids = (new URL(req.url).searchParams.get("ids") ?? "").split(",").filter(Boolean).slice(0, 50);
  return NextResponse.json(await (await getCatalogue()).stock(ids), { headers: { "Cache-Control": "no-store" } });
}
