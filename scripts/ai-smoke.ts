/**
 * Live smoke test of whichever AI provider is configured (default: free local Ollama if running, else the labelled sample).
 *   npm run ai:smoke            # never uses a paid provider unless AI_PROVIDER=anthropic AND AI_PAID_ENABLED=1 etc. (see src/lib/ai/budget.ts)
 */
import { z } from "zod";
import { generateStructured, registerPrompt } from "../src/lib/ai/structured";
import { usageLog } from "../src/lib/ai/budget";

async function main() {
  const P = registerPrompt({ id: "smoke.caption", version: 1 });
  const t0 = Date.now();
  const r = await generateStructured({
    feature: "smoke", prompt: P,
    system: "You write short product captions for an Indian handicraft marketplace. Reply with only JSON.",
    user: 'Product: handmade brass diya set of 6, price Rs 499. Return {"caption": string (max 120 chars), "hashtags": string[] (max 4)}.',
    schema: z.object({ caption: z.string().min(5).max(200), hashtags: z.array(z.string()).max(4) }),
    sample: () => ({ caption: "Sample caption (no model was available)", hashtags: ["sample"] }),
  });
  console.log(JSON.stringify({ ms: Date.now() - t0, ok: r.ok, ...(r.ok ? { provider: r.meta.provider, model: r.meta.model, mocked: r.meta.mocked, attempts: r.meta.attempts, costUsd: r.meta.costUsd, data: r.data } : { code: r.code, error: r.error }), usageRecords: usageLog().length }, null, 2));
  process.exit(r.ok ? 0 : 1);
}
void main();
