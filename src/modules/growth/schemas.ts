import { z } from "zod";

/** Models often return one item where a list is expected. Accept that shape slip; every content limit below is still enforced. */
const list = <T extends z.ZodTypeAny>(item: T, min: number, max: number) =>
  z.preprocess((v) => (v === undefined || v === null || Array.isArray(v) ? v : [v]), z.array(item).min(min).max(max));

export const OBJECTIVES = ["sales", "awareness", "clearance", "launch"] as const;
export const CHANNELS = ["instagram", "facebook", "youtube", "whatsapp", "email", "other"] as const;

export const CampaignInput = z.object({
  name: z.string().trim().min(2).max(120),
  objective: z.enum(OBJECTIVES),
  audience: z.string().trim().max(300).optional(),
  channel: z.enum(CHANNELS).default("instagram"),
  budgetPaise: z.number().int().min(0).default(0),
  productIds: z.array(z.string().uuid()).min(1).max(10),
});
export type CampaignInputT = z.infer<typeof CampaignInput>;

/** What the model may propose. Everything here is a hypothesis for the seller to review; none of it is a verified result. */
export const StrategySchema = z.object({
  positioning: z.string().min(5).max(400),
  audienceHypotheses: list(z.object({ segment: z.string().min(2).max(120), why: z.string().min(2).max(240) }), 1, 4),
  angles: list(z.object({ name: z.string().min(2).max(60), hook: z.string().min(2).max(160) }), 2, 4),
  captions: list(z.string().min(5).max(280), 2, 5),
  hashtags: list(z.string().regex(/^#[\p{L}\p{N}_]{2,30}$/u), 0, 10),
  reelScripts: list(z.object({
    title: z.string().min(2).max(80),
    scenes: list(z.object({ seconds: z.coerce.number().min(1).max(15), visual: z.string().min(2).max(160), voiceover: z.string().min(2).max(200) }), 3, 6),
  }), 1, 3),
  callsToAction: list(z.string().min(2).max(60), 1, 4),
  landingSections: list(z.object({ type: z.enum(["hero", "benefits", "story", "faq"]), heading: z.string().min(2).max(100), body: z.string().min(2).max(400) }), 3, 6),
  calendar: list(z.object({ day: z.coerce.number().int().min(1).max(30), platform: z.enum(["instagram", "facebook", "youtube", "whatsapp"]), idea: z.string().min(2).max(160) }), 0, 10),
  metricsToWatch: list(z.string().min(2).max(80), 2, 6),
  budgetNote: z.string().min(2).max(240),
});
export type Strategy = z.infer<typeof StrategySchema>;

export const FunnelSection = z.object({ type: z.enum(["hero", "benefits", "story", "faq", "products"]), heading: z.string().max(100), body: z.string().max(400).default("") });
export type FunnelSectionT = z.infer<typeof FunnelSection>;
