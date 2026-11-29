import { NextResponse } from "next/server";
import { getSql } from "@/lib/pg";
import { checkPincode } from "@/lib/delivery";
import { funnelCheckout, getPublishedFunnel, recordEvent } from "@/modules/growth/repo";
import { redirectTo, visitorFrom, withVisitor } from "@/modules/growth/visitor";
import { getAuth } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function POST(req: Request) {
  const sql = getSql();
  const f = await req.formData();
  const slug = field(f, "slug");
  const v = visitorFrom(req.headers.get("cookie"));
  const fail = (msg: string) => withVisitor(redirectTo(req, `/c/${encodeURIComponent(slug)}?err=${encodeURIComponent(msg)}#buy`), v);
  if (!sql) return NextResponse.json({ error: "database not configured" }, { status: 503 });
  const funnel = await getPublishedFunnel(sql, slug);
  if (!funnel) return NextResponse.json({ error: "page not found" }, { status: 404 });
  const productId = field(f, "product");
  const qty = Math.min(10, Math.max(1, Math.floor(Number(field(f, "qty") || 1)) || 1));
  const signedIn = (await getAuth()).user; // a signed-in buyer's order is linked to their account (so it shows under My orders)
  const buyer = { buyer_id: signedIn?.id ?? "", name: field(f, "name"), phone: field(f, "phone"), address: field(f, "address"), city: field(f, "city"), pincode: field(f, "pincode"), source: "web" };
  if (!productId) return fail("Choose a product");
  if (!buyer.name || !buyer.address || !/^\d{10}$/.test(buyer.phone)) return fail("Please fill in your name, a 10-digit phone number and your address");
  const pc = checkPincode(buyer.pincode);
  if (!pc.ok) return fail(pc.reason!);
  const utm = Object.fromEntries([...f.entries()].filter(([k]) => k.startsWith("utm_")).map(([k, val]) => [k, String(val)]));
  await recordEvent(sql, funnel.id, v.id, "add_to_cart", productId, utm).catch(() => {});
  const r = await funnelCheckout(sql, { funnelId: funnel.id, visitor: v.id, buyer, lines: [{ productId, qty }], utm });
  if (!r.ok) return fail(r.error);
  return withVisitor(redirectTo(req, `/c/${encodeURIComponent(slug)}/pay/${r.groupId}`), v);
}
