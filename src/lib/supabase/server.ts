import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { supabaseKey, supabaseUrl } from "@/lib/auth/config";

/**
 * Server-side Supabase client (current @supabase/ssr pattern). Session cookies are written HttpOnly: this app never uses a browser
 * Supabase client, so scripts in the page can never read a session token. Only the publishable key is used here, never the service key.
 */
export async function createClient() {
  const cookieStore = await cookies();
  return createServerClient(supabaseUrl()!, supabaseKey()!, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(list) {
        try { list.forEach(({ name, value, options }) => cookieStore.set(name, value, { ...options, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" })); }
        catch { /* called from a Server Component: the proxy refreshes the session instead */ }
      },
    },
  });
}
