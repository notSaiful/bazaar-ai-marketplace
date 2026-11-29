/**
 * Which authentication is in force. Real (Supabase) and demo authentication never mix, and demo can never run silently in production:
 *   AUTH_MODE=supabase   real accounts (needs SUPABASE_URL + SUPABASE_PUBLISHABLE_KEY)
 *   AUTH_MODE=demo       the demo role switcher; in production this must be set on purpose
 *   unset                development: demo.  production: "unconfigured", every privileged area is denied
 */
export type AuthMode = "supabase" | "demo" | "unconfigured";

export const supabaseUrl = () => process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
export const supabaseKey = () => process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export function authMode(env: Record<string, string | undefined> = process.env): AuthMode {
  const m = env.AUTH_MODE;
  if (m === "supabase") return (env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL) && (env.SUPABASE_PUBLISHABLE_KEY ?? env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY) ? "supabase" : "unconfigured";
  if (m === "demo") return "demo";
  return env.NODE_ENV === "production" ? "unconfigured" : "demo";
}

/** Only same-site paths: blocks open redirects through ?next= . */
export const safeNext = (next: string | null | undefined, fallback = "/") =>
  next && /^\/(?![\/\\])[^\s]*$/.test(next) && !next.includes("://") ? next : fallback;
