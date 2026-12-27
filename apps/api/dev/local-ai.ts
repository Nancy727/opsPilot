import type { AiBinding, Env } from '../src/env';
/** Local development uses a real model on this computer through Ollama. Without Ollama, AI stays off and OpsPilot says so. */
const post = async (base: string, path: string, body: unknown) => { const r = await fetch(base + path, { method: 'POST', body: JSON.stringify(body) }); if (!r.ok) throw new Error(`Ollama answered HTTP ${r.status}`); return (await r.json()) as Record<string, unknown>; };
const binding = (base: string): AiBinding => ({
  async run(model, raw) {
    const i = raw as { text?: string[]; messages?: unknown; max_tokens?: number; temperature?: number; response_format?: { json_schema?: unknown } };
    if (i.text) return { data: (await post(base, '/api/embed', { model, input: i.text })).embeddings };
    const r = await post(base, '/api/chat', { model, messages: i.messages, stream: false, keep_alive: '30m', ...(i.response_format?.json_schema ? { format: i.response_format.json_schema } : {}), options: { num_predict: i.max_tokens, temperature: i.temperature, num_ctx: 6144 } }); return { response: (r.message as { content?: string } | undefined)?.content ?? '' };
  },
});
let seen: { at: number; names: string[] } | null = null;
export async function localAi(e: Env & { OLLAMA_URL?: string; LOCAL_AI_MODEL?: string; LOCAL_EMBED_MODEL?: string }): Promise<Partial<Env>> {
  const base = (e.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, ''), chat = e.LOCAL_AI_MODEL || 'qwen2.5:3b', words = e.LOCAL_EMBED_MODEL || 'all-minilm'; if (e.OLLAMA_URL === 'off') return {};
  if (!seen || Date.now() - seen.at > 20_000) { let names: string[] = []; try { const r = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(1500) }); names = ((await r.json()) as { models?: { name: string }[] }).models?.map((m) => m.name) ?? []; } catch { /* Ollama is not running. */ } seen = { at: Date.now(), names }; }
  const has = (n: string) => seen!.names.some((x) => x === n || x === `${n}:latest`); if (!has(chat) && !has(words)) return {};
  return { AI: binding(base), AI_ENABLED: 'true', AI_DEADLINE_MS: '120000', AI_LOCAL: 'true', ...(has(chat) ? { AI_MODEL: chat, AI_NEURONS_PER_M_INPUT: '1', AI_NEURONS_PER_M_OUTPUT: '1' } : {}), ...(has(words) ? { EMBED_MODEL: words, EMBED_NEURONS_PER_M: '1' } : {}) };
}
