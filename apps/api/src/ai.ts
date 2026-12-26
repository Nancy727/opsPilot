import { allows, DAY, LIMITS, redact, SYSTEM_PROMPT, validateModelOutput, type Diagnosis, type Snapshot } from '@opspilot/domain';
import { aiReady, type Ctx } from './env';
import { consume, level } from './quota';
import { HttpError } from './util';
export const AI_DEADLINE = 12_000, NEURON_CEILING = 5_000;
export async function infer(c: Ctx, owner: string, optedIn: boolean, s: Snapshot, question?: { q: string; history: { question: string; answer: string }[] }): Promise<{ result: Diagnosis | null; reason: string | null }> {
  if (!aiReady(c.env)) return { result: null, reason: null };
  if (!optedIn) return { result: null, reason: null };
  if (!allows(await level(c)).ai) return { result: null, reason: 'AI is paused to protect the free allowance.' };
  const prompt = JSON.stringify({ evidence: s.items.map((i) => ({ id: i.id, kind: i.kind, text: redact(i.text).text.slice(0, 500) })), severity: s.severity, state: s.lifecycle, ...(question ? { question: redact(question.q).text, recent: question.history.slice(-4).map((h) => ({ question: redact(h.question).text.slice(0, 300), answer: redact(h.answer).text.slice(0, 300) })) } : {}) }).slice(0, LIMITS.aiInputChars);
  // Two characters per token overestimates input, so the reserved units are an upper bound for ordinary text.
  const units = Math.ceil((((prompt.length + SYSTEM_PROMPT.length) / 2) * Number(c.env.AI_NEURONS_PER_M_INPUT) + LIMITS.aiMaxTokens * Number(c.env.AI_NEURONS_PER_M_OUTPUT)) / 1e6);
  try {
    await consume(c, 'ai', owner, DAY, LIMITS.aiPerDay, 'ai'); await consume(c, 'ai_global', 'all', DAY, LIMITS.aiGlobalPerDay, 'ai');
    const w = Math.floor(c.now / DAY) * DAY, r = units <= NEURON_CEILING && (await c.db.prepare("INSERT INTO quotas (scope,key,window,used,expires_at) VALUES ('neurons','all',?,?,?) ON CONFLICT (scope,key,window) DO UPDATE SET used=used+excluded.used WHERE used+excluded.used<=? RETURNING used").bind(w, units, w + 2 * DAY, NEURON_CEILING).first());
    if (!r) return { result: null, reason: 'Today’s AI allowance is used.' };
  } catch (e) { if (e instanceof HttpError) return { result: null, reason: 'Today’s AI allowance is used.' }; throw e; }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const out = await Promise.race([c.env.AI!.run(c.env.AI_MODEL!, { messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: prompt }], max_tokens: LIMITS.aiMaxTokens, temperature: 0.1 }), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('deadline')), AI_DEADLINE); })]);
    const v = (out as { response?: unknown })?.response, text = typeof v === 'string' ? v : v && typeof v === 'object' ? JSON.stringify(v) : '';
    const result = text.length <= 8000 ? validateModelOutput(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''), s) : null;
    return result ? { result, reason: null } : { result: null, reason: 'The AI answer did not pass checks, so rules were used.' };
  } catch { return { result: null, reason: 'The AI service did not answer in time, so rules were used.' }; } finally { if (timer !== undefined) clearTimeout(timer); }
}
