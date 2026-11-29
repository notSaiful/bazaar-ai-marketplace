/** Loads the shared marketplace log from Supabase once per server instance, before requests are served. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { syncShared } = await import("./lib/shared");
  try {
    await syncShared(true);
  } catch (e) {
    console.error("[bazaar] could not load shared state from Supabase:", e);
  }
}
