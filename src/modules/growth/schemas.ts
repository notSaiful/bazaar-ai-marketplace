import { z } from "zod";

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
  audienceHypotheses: z.array(z.object({ segment: z.string().min(2).max(120), why: z.string().min(2).max(240) })).min(1).max(4),
  angles: z.array(z.object({ name: z.string().min(2).max(60), hook: z.string().min(2).max(160) })).min(2).max(4),
  captions: z.array(z.string().min(5).max(280)).min(2).max(5),
  hashtags: z.array(z.string().regex(/^#[\p{L}\p{N}_]{2,30}$/u)).max(10),
  reelScripts: z.array(z.object({
    title: z.string().min(2).max(80),
    scenes: z.array(z.object({ seconds: z.number().min(1).max(15), visual: z.string().min(2).max(160), voiceover: z.string().min(2).max(200) })).min(3).max(6),
  })).min(1).max(3),
  callsToAction: z.array(z.string().min(2).max(60)).min(1).max(4),
  landingSections: z.array(z.object({ type: z.enum(["hero", "benefits", "story", "faq"]), heading: z.string().min(2).max(100), body: z.string().min(2).max(400) })).min(3).max(6),
  calendar: z.array(z.object({ day: z.number().int().min(1).max(30), platform: z.enum(["instagram", "facebook", "youtube", "whatsapp"]), idea: z.string().min(2).max(160) })).max(10),
  metricsToWatch: z.array(z.string().min(2).max(80)).min(2).max(6),
  budgetNote: z.string().min(2).max(240),
});
export type Strategy = z.infer<typeof StrategySchema>;

export const FunnelSection = z.object({ type: z.enum(["hero", "benefits", "story", "faq", "products"]), heading: z.string().max(100), body: z.string().max(400).default("") });
export type FunnelSectionT = z.infer<typeof FunnelSection>;
