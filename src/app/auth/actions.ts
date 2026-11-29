"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { authMode, safeNext } from "@/lib/auth/config";

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
async function origin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return process.env.SITE_URL ?? `${proto}://${host}`;
}
const to = (path: string, params: Record<string, string>): never => { redirect(`${path}?${new URLSearchParams(params)}`); };
function requireReal() { if (authMode() !== "supabase") redirect("/auth-not-configured"); }

export async function signUpAction(form: FormData) {
  requireReal();
  const email = text(form, "email").toLowerCase(), password = String(form.get("password") ?? ""), name = text(form, "name"), next = safeNext(text(form, "next"), "/");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) to("/register", { err: "Enter a valid email address", next });
  if (password.length < 8) to("/register", { err: "Use a password of at least 8 characters", next });
  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({ email, password, options: { data: { full_name: name }, emailRedirectTo: `${await origin()}/auth/callback?next=${encodeURIComponent(next)}` } });
  // The same message whether or not the address is already registered: the form must not reveal who has an account.
  if (error && !/already|registered/i.test(error.message)) to("/register", { err: "We could not create the account. Try again in a moment.", next });
  to("/login", { msg: "Check your email: we sent a link to confirm your address. You can sign in once you have confirmed it.", next });
}

export async function signInAction(form: FormData) {
  requireReal();
  const next = safeNext(text(form, "next"), "/");
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email: text(form, "email").toLowerCase(), password: String(form.get("password") ?? "") });
  if (error) to("/login", { err: "That email and password do not match, or the email has not been confirmed yet.", next });
  redirect(next);
}

export async function signOutAction() {
  if (authMode() === "supabase") { const supabase = await createClient(); await supabase.auth.signOut(); }
  redirect("/");
}

export async function forgotPasswordAction(form: FormData) {
  requireReal();
  const supabase = await createClient();
  await supabase.auth.resetPasswordForEmail(text(form, "email").toLowerCase(), { redirectTo: `${await origin()}/auth/callback?next=/reset-password` });
  to("/forgot-password", { msg: "If that address has an account, a reset link is on its way." });
}

export async function resetPasswordAction(form: FormData) {
  requireReal();
  const password = String(form.get("password") ?? "");
  if (password.length < 8) to("/reset-password", { err: "Use a password of at least 8 characters" });
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) to("/reset-password", { err: "That reset link has expired. Request a new one." });
  await supabase.auth.signOut(); // end the recovery session: the user signs in fresh with the new password
  to("/login", { msg: "Password updated. Sign in with your new password." });
}
