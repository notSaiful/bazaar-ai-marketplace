import { NextResponse, type NextRequest } from "next/server";
import { authMode } from "@/lib/auth/config";
import { updateSession } from "@/lib/supabase/proxy";

/**
 * Request gate. Demo mode: untouched. Real mode: refresh the session, require sign-in for private areas, and fence off the parts of the
 * application that still run on the in-memory demo store, so a real account can never be shown (or write) demo data as if it were real.
 * Unconfigured production: every privileged area is denied.
 */
const PRIVATE = /^\/(seller|admin|account|checkout|pay)(\/|$)/;
const MEMORY_PAGES = /^\/(admin(?!\/(shops|products|reels))|compare|wishlist)(\/|$)/;
const MEMORY_API = /^\/api\/(claim|mcp|assistant|copilot|listing|reset)(\/|$)/;

export async function proxy(req: NextRequest) {
  const mode = authMode();
  const path = req.nextUrl.pathname;
  // The root layout picks the shell (shop, seller workspace, admin centre) from the path.
  req.headers.set("x-pathname", path);
  if (mode === "demo") return NextResponse.next({ request: req });
  const rewrite = (to: string) => NextResponse.rewrite(new URL(to, req.url), { request: req });
  if (mode === "unconfigured") {
    if (PRIVATE.test(path) || /^\/api\/(checkout|payments|claim|role)/.test(path)) return path.startsWith("/api/") ? NextResponse.json({ error: "Authentication is not configured" }, { status: 503 }) : rewrite("/auth-not-configured");
    return NextResponse.next({ request: req });
  }
  const { response, claims } = await updateSession(req);
  const signIn = () => { const u = new URL("/login", req.url); u.searchParams.set("next", path + req.nextUrl.search); return NextResponse.redirect(u); };
  if (PRIVATE.test(path) && !claims) return signIn();
  if (path === "/orders" || path.startsWith("/orders/")) { const u = req.nextUrl.clone(); u.pathname = "/account" + path; return NextResponse.redirect(u); } // order history lives under /account for real accounts
  if (path === "/seller/hub") { const u = req.nextUrl.clone(); u.pathname = "/seller"; return NextResponse.redirect(u); } // one seller overview, one place
  if (path === "/admin") return rewrite("/admin/shops");
  if (MEMORY_API.test(path)) return NextResponse.json({ error: "This feature is being moved to the database and is disabled for real accounts for now" }, { status: 503 });
  if (MEMORY_PAGES.test(path)) return rewrite("/migrating");
  return response;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|opengraph-image.png|robots.txt|sitemap.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp|mp4)$).*)"] };
