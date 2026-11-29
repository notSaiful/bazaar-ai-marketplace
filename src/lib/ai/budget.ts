/**
 * Spending control for model calls. Nothing paid can run unless it is explicitly enabled, has a key, a daily budget and
 * configured token prices (without prices the cost cannot be enforced, so the call is refused). Free providers are only rate limited.
 */
export interface UsageRecord {
  at: number; provider: string; model: string; feature: string; promptId: string; promptVersion: number;
  inputTokens: number; outputTokens: number; costUsd: number; ok: boolean; mocked: boolean; error?: string;
}
export interface AiLimits {
  paidEnabled: boolean;
  dailyBudgetUsd: number;
  maxOutputTokens: number;
  perMinute: number;
  timeoutMs: number;
  /** USD per million tokens; both must be set for a paid provider to run. */
  priceInPerMTok?: number;
  priceOutPerMTok?: number;
}

export function limitsFromEnv(env: Record<string, string | undefined> = process.env): AiLimits {
  const n = (v: string | undefined, d: number) => { const x = Number(v); return Number.isFinite(x) && v !== undefined && v !== "" ? x : d; };
  return {
    paidEnabled: env.AI_PAID_ENABLED === "1",
    dailyBudgetUsd: n(env.AI_DAILY_BUDGET_USD, 0),
    maxOutputTokens: n(env.AI_MAX_OUTPUT_TOKENS, 1024),
    perMinute: n(env.AI_RATE_PER_MINUTE, 30),
    timeoutMs: n(env.AI_TIMEOUT_MS, 20000),
    priceInPerMTok: env.AI_PRICE_IN_PER_MTOK ? n(env.AI_PRICE_IN_PER_MTOK, NaN) : undefined,
    priceOutPerMTok: env.AI_PRICE_OUT_PER_MTOK ? n(env.AI_PRICE_OUT_PER_MTOK, NaN) : undefined,
  };
}

const log: UsageRecord[] = [];
export const usageLog = () => log.slice();
export const resetUsage = () => { log.length = 0; };
export const recordUsage = (r: UsageRecord) => { log.push(r); if (log.length > 5000) log.shift(); };

const DAY = 86_400_000;
export const spendSince = (since: number) => log.filter((r) => r.at >= since).reduce((a, r) => a + r.costUsd, 0);
export const spentToday = (now = Date.now()) => spendSince(now - DAY);

export type Guard = { ok: true } | { ok: false; code: "rate_limited" | "paid_disabled" | "no_budget" | "no_price" | "over_budget"; reason: string };

/** Worst-case cost of one call, from configured prices (input estimated at ~4 chars per token). */
export function estimateCostUsd(l: AiLimits, inputChars: number, maxOut: number): number {
  if (l.priceInPerMTok === undefined || l.priceOutPerMTok === undefined) return NaN;
  return (Math.ceil(inputChars / 4) * l.priceInPerMTok + maxOut * l.priceOutPerMTok) / 1e6;
}

export function guard(provider: { id: string; paid: boolean }, l: AiLimits, estCostUsd: number, now = Date.now()): Guard {
  const lastMinute = log.filter((r) => r.at >= now - 60_000).length;
  if (lastMinute >= l.perMinute) return { ok: false, code: "rate_limited", reason: `More than ${l.perMinute} AI calls in the last minute` };
  if (!provider.paid) return { ok: true };
  if (!l.paidEnabled) return { ok: false, code: "paid_disabled", reason: `${provider.id} is a paid provider and AI_PAID_ENABLED is not 1` };
  if (!(l.dailyBudgetUsd > 0)) return { ok: false, code: "no_budget", reason: "AI_DAILY_BUDGET_USD is not set to a positive amount" };
  if (!Number.isFinite(estCostUsd)) return { ok: false, code: "no_price", reason: "AI_PRICE_IN_PER_MTOK and AI_PRICE_OUT_PER_MTOK must both be set so the spend can be enforced" };
  if (spentToday(now) + estCostUsd > l.dailyBudgetUsd) return { ok: false, code: "over_budget", reason: `Daily AI budget of $${l.dailyBudgetUsd} would be exceeded` };
  return { ok: true };
}
