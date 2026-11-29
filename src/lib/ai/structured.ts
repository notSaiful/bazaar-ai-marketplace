/**
 * Provider-independent structured generation: choose a provider, apply the spending guard, ask for JSON, validate with Zod,
 * repair once, record usage. The model only proposes; callers decide what to do with validated data.
 */
import type { ZodType } from "zod";
import { anthropicProvider, mockProvider, ollamaProvider, type AiProvider, type Fetch } from "./providers";
import { estimateCostUsd, guard, limitsFromEnv, recordUsage, type AiLimits } from "./budget";

export interface PromptRef { id: string; version: number }
const registry = new Map<string, number>();
/** Prompts must be registered so every usage record can be traced to the exact prompt version. */
export function registerPrompt(p: PromptRef) { registry.set(p.id, p.version); return p; }

export interface AiMeta { provider: string; model: string; promptId: string; promptVersion: number; inputTokens: number; outputTokens: number; costUsd: number; mocked: boolean; attempts: number }
export type AiResult<T> = { ok: true; data: T; meta: AiMeta } | { ok: false; code: string; error: string; meta?: Partial<AiMeta> };

export interface Env { limits: AiLimits; ollamaUp: () => Promise<boolean>; anthropicKey?: string; providerPref: string; fetch?: Fetch }
export function envFromProcess(): Env {
  return { limits: limitsFromEnv(), ollamaUp: () => ollamaReachable(), anthropicKey: process.env.ANTHROPIC_API_KEY, providerPref: process.env.AI_PROVIDER ?? "auto" };
}

let ollamaCache: { at: number; up: boolean } | null = null;
export async function ollamaReachable(f: Fetch = fetch, url = process.env.OLLAMA_URL ?? "http://localhost:11434"): Promise<boolean> {
  if (ollamaCache && Date.now() - ollamaCache.at < 30_000) return ollamaCache.up;
  let up = false;
  try { const r = await f(`${url.replace(/\/$/, "")}/api/tags`, { signal: AbortSignal.timeout(1500) }); up = r.ok; } catch { up = false; }
  ollamaCache = { at: Date.now(), up };
  return up;
}
export const resetOllamaCache = () => { ollamaCache = null; };

/** auto: free local model if it is running, else the deterministic sample. A paid provider is only used when explicitly requested. */
export async function chooseProvider(env: Env, sample: () => unknown, override?: AiProvider): Promise<AiProvider | { error: string; code: string }> {
  if (override) return override;
  switch (env.providerPref) {
    case "mock": return mockProvider(sample);
    case "ollama": return ollamaProvider({ fetch: env.fetch });
    case "anthropic":
      if (!env.anthropicKey) return { error: "ANTHROPIC_API_KEY is not set", code: "no_key" };
      return anthropicProvider({ apiKey: env.anthropicKey, fetch: env.fetch });
    default: return (await env.ollamaUp()) ? ollamaProvider({ fetch: env.fetch }) : mockProvider(sample);
  }
}

const extractJson = (text: string): unknown => {
  const t = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try { return JSON.parse(t); } catch { /* fall through to the first balanced object */ }
  const start = t.indexOf("{");
  if (start < 0) throw new Error("no JSON object in the reply");
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === "{") depth++; else if (c === "}" && --depth === 0) return JSON.parse(t.slice(start, i + 1));
  }
  throw new Error("unterminated JSON object in the reply");
};

export async function generateStructured<T>(a: {
  feature: string; prompt: PromptRef; system: string; user: string; schema: ZodType<T>;
  /** Deterministic sample output used when no real model is available. Always labelled `mocked`. */
  sample: () => unknown; env?: Env; provider?: AiProvider;
}): Promise<AiResult<T>> {
  if (registry.get(a.prompt.id) !== a.prompt.version) return { ok: false, code: "unregistered_prompt", error: `Prompt ${a.prompt.id} v${a.prompt.version} is not registered` };
  const env = a.env ?? envFromProcess();
  const p = await chooseProvider(env, a.sample, a.provider);
  if ("error" in p) return { ok: false, code: p.code, error: p.error };
  const maxOut = env.limits.maxOutputTokens;
  let attempts = 0, inTok = 0, outTok = 0, cost = 0, user = a.user, lastErr = "";
  for (; attempts < 2;) {
    const est = p.paid ? estimateCostUsd(env.limits, a.system.length + user.length, maxOut) : 0;
    const g = guard(p, env.limits, est);
    if (!g.ok) return { ok: false, code: g.code, error: g.reason, meta: { provider: p.id, promptId: a.prompt.id, promptVersion: a.prompt.version, attempts } };
    attempts++;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), env.limits.timeoutMs);
    const at = Date.now();
    try {
      const r = await p.generate({ system: a.system, user, maxTokens: maxOut, signal: ctl.signal, json: true });
      const c = p.paid ? ((r.inputTokens * (env.limits.priceInPerMTok ?? 0)) + (r.outputTokens * (env.limits.priceOutPerMTok ?? 0))) / 1e6 : 0;
      inTok += r.inputTokens; outTok += r.outputTokens; cost += c;
      let parsed: T | undefined, err = "";
      try { const s = a.schema.safeParse(extractJson(r.text)); if (s.success) parsed = s.data; else err = s.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "root"}: ${i.message}`).join("; "); } catch (e) { err = (e as Error).message; }
      recordUsage({ at, provider: p.id, model: r.model, feature: a.feature, promptId: a.prompt.id, promptVersion: a.prompt.version, inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: c, ok: parsed !== undefined, mocked: p.id === "mock", error: err || undefined });
      if (parsed !== undefined) return { ok: true, data: parsed, meta: { provider: p.id, model: r.model, promptId: a.prompt.id, promptVersion: a.prompt.version, inputTokens: inTok, outputTokens: outTok, costUsd: cost, mocked: p.id === "mock", attempts } };
      lastErr = err;
      user = `${a.user}\n\nYour previous reply was invalid (${err}). Reply again with ONLY a JSON object that matches the schema.`;
    } catch (e) {
      lastErr = ctl.signal.aborted ? "timed out" : (e as Error).message;
      recordUsage({ at, provider: p.id, model: p.model, feature: a.feature, promptId: a.prompt.id, promptVersion: a.prompt.version, inputTokens: 0, outputTokens: 0, costUsd: 0, ok: false, mocked: p.id === "mock", error: lastErr });
      if (!ctl.signal.aborted) break; // a transport/provider error is not retried (no hidden extra spend); a timeout gets the single repair attempt
    } finally { clearTimeout(timer); }
  }
  return { ok: false, code: "invalid_output", error: lastErr || "The model did not return valid output", meta: { provider: p.id, promptId: a.prompt.id, promptVersion: a.prompt.version, attempts } };
}
