import { cookies } from "next/headers";
import { chunkNames, encodeLog } from "./state";
import { exportLog, isDirty, markClean, sharedMode } from "./store";
import { persistShared, syncShared } from "./shared";

const base = () => ({ httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 7 });

/**
 * Writes this visitor's mutation log to the signed state cookie. Call once at the end of every
 * request that mutates state (server actions, POST route handlers). No-op when nothing changed.
 */
export async function persistState(): Promise<void> {
  if (!isDirty()) return;
  if (sharedMode()) return persistShared(); // Supabase: one shared marketplace instead of a per-visitor cookie
  const chunks = encodeLog(exportLog());
  if (chunks === null) throw new Error("Your demo session is full. Open Admin and choose “Reset demo data”.");
  const jar = await cookies();
  const names = chunkNames();
  names.forEach((n, i) => {
    if (i < chunks.length) jar.set(n, chunks[i], base());
    else if (jar.get(n)) jar.set(n, "", { ...base(), maxAge: 0 });
  });
  markClean();
}

/** Runs a mutating handler and persists state afterwards (also when it redirects). */
export async function withState<T>(fn: () => Promise<T> | T): Promise<T> {
  await beginMutation();
  try {
    return await fn();
  } finally {
    await persistState();
  }
}

/** Call at the start of a mutating request so it works on the latest shared state (no-op without Supabase). */
export async function beginMutation(): Promise<void> {
  await syncShared(true);
}
