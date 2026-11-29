import { NextResponse } from "next/server";
import { getSql } from "@/lib/pg";
import { addLead, getPublishedFunnel } from "@/modules/growth/repo";
import { redirectTo } from "@/modules/growth/visitor";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const sql = getSql(); const f = await req.formData();
  const slug = String(f.get("slug") ?? ""), email = String(f.get("email") ?? "");
  const funnel = sql ? await getPublishedFunnel(sql, slug) : null;
  if (!sql || !funnel) return NextResponse.json({ error: "page not found" }, { status: 404 });
  try { await addLead(sql, funnel.id, email, f.get("consent") === "on"); } catch { return redirectTo(req, `/c/${encodeURIComponent(slug)}?err=${encodeURIComponent("Please enter a valid email and tick the consent box")}#updates`); }
  return redirectTo(req, `/c/${encodeURIComponent(slug)}?lead=1#updates`);
}
