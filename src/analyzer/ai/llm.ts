// Minimal Anthropic Messages API client (plain fetch, no SDK) plus a lenient JSON extractor.

export interface LlmClient {
  readonly name: string;
  complete(opts: { model: string; system: string; prompt: string; maxTokens: number }): Promise<string>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function anthropicClient(apiKey: string, opts: { timeoutMs: number; deadline: number }): LlmClient {
  return {
    name: 'anthropic',
    async complete({ model, system, prompt, maxTokens }) {
      for (let attempt = 0; ; attempt++) {
        const left = opts.deadline - Date.now();
        if (left < 15_000) throw new Error('AI time budget used up');
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: prompt }] }),
          signal: AbortSignal.timeout(Math.min(opts.timeoutMs, left)),
        });
        if (res.ok) {
          const j = (await res.json()) as { content: { type: string; text?: string }[]; stop_reason?: string };
          const text = j.content.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
          if (j.stop_reason === 'max_tokens') throw new Error(`${model} hit max_tokens; output truncated`);
          return text;
        }
        const body = await res.text();
        const retryable = res.status === 429 || res.status === 529 || res.status >= 500;
        const wait = 3000 * 2 ** attempt;
        if (!retryable || attempt >= 3 || Date.now() + wait > opts.deadline - 15_000) {
          throw new Error(`Anthropic API ${res.status}: ${body.slice(0, 300)}`);
        }
        await sleep(wait);
      }
    },
  };
}

/** Pull the first JSON array/object out of a model reply (tolerates code fences and stray prose). */
export function extractJson<T>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.search(/[[{]/);
  if (start < 0) throw new Error('No JSON found in model reply');
  const open = body[start];
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < body.length; i++) {
    const ch = body[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close && --depth === 0) return JSON.parse(body.slice(start, i + 1)) as T;
  }
  throw new Error('Unterminated JSON in model reply');
}
