import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";

export const VISITOR_COOKIE = "gv";
const valid = (v: string | undefined | null): v is string => !!v && /^[a-f0-9]{24}$/.test(v);

/** The anonymous, first-party visitor id for funnel analytics (random, no personal data). */
export function visitorFrom(cookieHeader: string | null): { id: string; isNew: boolean } {
  const m = /(?:^|;\s*)gv=([a-f0-9]{24})/.exec(cookieHeader ?? "");
  return valid(m?.[1]) ? { id: m![1], isNew: false } : { id: randomBytes(12).toString("hex"), isNew: true };
}
export function withVisitor<T extends NextResponse>(res: T, v: { id: string; isNew: boolean }): T {
  if (v.isNew) res.cookies.set(VISITOR_COOKIE, v.id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 30 });
  return res;
}
export const redirectTo = (req: Request, path: string) => NextResponse.redirect(new URL(path, req.url), 303);
