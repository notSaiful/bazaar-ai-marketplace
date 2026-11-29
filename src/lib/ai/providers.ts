/** Model providers behind one interface. Only the mock and local Ollama are free; Anthropic is paid and guarded (see budget.ts). */
export interface GenerateRequest { system: string; user: string; maxTokens: number; signal?: AbortSignal; json?: boolean }
export interface GenerateResult { text: string; inputTokens: number; outputTokens: number; model: string }
export interface AiProvider {
  id: "mock" | "ollama" | "anthropic";
  paid: boolean;
  model: string;
  generate(req: GenerateRequest): Promise<GenerateResult>;
}
export type Fetch = typeof fetch;

/** Deterministic: returns whatever the caller registered as the sample output for this request. */
export function mockProvider(sample: () => unknown): AiProvider {
  return {
    id: "mock", paid: false, model: "deterministic-sample",
    async generate(req) { const text = JSON.stringify(sample()); return { text, inputTokens: Math.ceil((req.system.length + req.user.length) / 4), outputTokens: Math.ceil(text.length / 4), model: "deterministic-sample" }; },
  };
}

/** Local model on this machine through Ollama. Free, private, slower, quality depends on the model. */
export function ollamaProvider(opts: { url?: string; model?: string; fetch?: Fetch } = {}): AiProvider {
  const url = (opts.url ?? process.env.OLLAMA_URL ?? "http://localhost:11434").replace(/\/$/, "");
  const model = opts.model ?? process.env.AI_OLLAMA_MODEL ?? "qwen3.8-claude";
  const f = opts.fetch ?? fetch;
  return {
    id: "ollama", paid: false, model,
    async generate(req) {
      // Reasoning models (e.g. qwen3.x) otherwise spend the whole token budget "thinking" and return empty content.
      // Non-reasoning models may reject the flag, so retry once without it.
      const call = (think: boolean | undefined) => f(`${url}/api/chat`, {
        method: "POST", headers: { "content-type": "application/json" }, signal: req.signal,
        body: JSON.stringify({ model, stream: false, think, format: req.json ? "json" : undefined, options: { num_predict: req.maxTokens, temperature: 0.4 },
          messages: [{ role: "system", content: req.system }, { role: "user", content: req.user }] }),
      });
      let res = await call(false);
      if (res.status === 400) res = await call(undefined);
      if (!res.ok) throw new Error(`ollama ${res.status}`);
      const j = (await res.json()) as { message?: { content?: string; thinking?: string }; prompt_eval_count?: number; eval_count?: number; done_reason?: string };
      const text = j.message?.content ?? "";
      if (!text.trim() && j.message?.thinking) throw new Error(`${model} used its whole ${req.maxTokens}-token budget thinking (done_reason ${j.done_reason}); raise AI_MAX_OUTPUT_TOKENS or pick a non-reasoning model`);
      return { text, inputTokens: j.prompt_eval_count ?? 0, outputTokens: j.eval_count ?? 0, model };
    },
  };
}

/** Anthropic Messages API over plain fetch. Paid: never reached unless the guard allows it. */
export function anthropicProvider(opts: { apiKey: string; model?: string; fetch?: Fetch }): AiProvider {
  const model = opts.model ?? process.env.AI_MODEL ?? "claude-sonnet-5-5";
  const f = opts.fetch ?? fetch;
  return {
    id: "anthropic", paid: true, model,
    async generate(req) {
      const res = await f("https://api.anthropic.com/v1/messages", {
        method: "POST", signal: req.signal,
        headers: { "content-type": "application/json", "x-api-key": opts.apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: req.maxTokens, system: req.system, messages: [{ role: "user", content: req.user }] }),
      });
      if (!res.ok) throw new Error(`anthropic ${res.status}`);
      const j = (await res.json()) as { content?: { type: string; text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } };
      return { text: (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join(""), inputTokens: j.usage?.input_tokens ?? 0, outputTokens: j.usage?.output_tokens ?? 0, model };
    },
  };
}
