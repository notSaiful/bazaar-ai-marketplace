/**
 * Shared marketplace state on Supabase.
 *
 * When Supabase is configured, the per-visitor cookie log (state.ts) is replaced by ONE ordered log
 * of successful mutations in the `event_log` table, so every visitor and every serverless instance
 * sees the same sellers, products, orders and ledger. Each instance keeps the replayed state in
 * memory and only fetches rows newer than the last id it has seen.
 *
 * Writes use optimistic concurrency: `append_events(p_after, p_events)` only succeeds if nobody else
 * appended since `p_after`. On a conflict the new rows are fetched, this request's entries are
 * re-checked against the fresh state (e.g. the last item was just sold), and the append is retried.
 */
import { supabaseService } from "./supabase";
import type { LogEntry } from "./state";
import { applyEntries, forkHolder, holder, pendingLog, seedHolder, setSharedCache, sharedCache, type SharedCache } from "./store";

const PAGE = 1000;
const FRESH_MS = 400;
let inflight: Promise<void> | null = null;
let syncedAt = 0;

export const sharedEnabled = () => process.env.SHARED_STATE !== "off" && !!supabaseService();

function cache(): SharedCache {
  let c = sharedCache();
  if (!c) {
    c = { h: seedHolder(), lastId: 0, kick: () => void syncShared().catch(() => {}) };
    setSharedCache(c);
  }
  return c;
}

async function pull(): Promise<void> {
  const sb = supabaseService()!;
  const c = cache();
  for (;;) {
    const { data, error } = await sb.from("event_log").select("id,name,args,at").gt("id", c.lastId).order("id").limit(PAGE);
    if (error) throw new Error(`Supabase event_log read failed: ${error.message}`);
    if (!data?.length) break;
    // `reset_events()` deletes the log and leaves a "__reset__" marker, so other instances start over from the seed.
    let batch: LogEntry[] = [];
    for (const r of data) {
      if (r.name === "__reset__") { batch = []; c.h = seedHolder(); continue; }
      batch.push([r.name, r.args, Number(r.at)] as LogEntry);
      if (batch.length >= 200) { applyEntries(c.h, batch); batch = []; }
    }
    applyEntries(c.h, batch);
    c.lastId = Number(data[data.length - 1].id);
    if (data.length < PAGE) break;
  }
  syncedAt = Date.now();
}

/** Brings this instance up to date with Supabase. Cheap when called often (single flight + short freshness window). */
export async function syncShared(force = false): Promise<void> {
  if (!sharedEnabled()) return;
  cache();
  if (!force && Date.now() - syncedAt < FRESH_MS) return;
  inflight ??= pull().finally(() => { inflight = null; });
  return inflight;
}

/** Appends this request's new entries (and a pending reset) to the shared log. */
export async function persistShared(): Promise<void> {
  const h = holder();
  if (!h.dirty) return;
  const sb = supabaseService()!;
  const c = cache();
  if (h.reset) {
    const { error } = await sb.rpc("reset_events");
    if (error) throw new Error(`Could not reset demo data: ${error.message}`);
    h.reset = false;
    await syncShared(true);
  }
  const pending = pendingLog();
  for (let attempt = 0; pending.length && attempt < 5; attempt++) {
    await syncShared(true);
    const probe = forkHolder(c.h);
    const after = c.lastId;
    const rejected = applyEntries(probe, pending);
    if (rejected.length) throw new Error("Someone else changed this just now (for example the last item sold). Please refresh and try again.");
    const { data, error } = await sb.rpc("append_events", { p_after: after, p_events: pending });
    if (error) throw new Error(`Could not save to Supabase: ${error.message}`);
    if (Number(data) < 0) continue; // another instance appended first: re-check on fresh state and retry
    if (c.lastId === after && Number(data) > after) { probe.base = probe.log.length; c.h = probe; c.lastId = Number(data); }
    h.dirty = false;
    return;
  }
  if (pending.length) throw new Error("The marketplace is busy. Please try again.");
  h.dirty = false;
}
