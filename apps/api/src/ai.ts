import { allows, DAY, LIMITS, redact, diagnosisSchema, SYSTEM_PROMPT, validateModelOutput, type Diagnosis, type Snapshot } from '@opspilot/domain';
import { AI_CONSENT } from '@opspilot/contracts';
import { aiReady, type Ctx } from './env';
import { consume, level } from './quota';
import { HttpError, one } from './util';
export const AI_DEADLINE = 12_000, NEURON_CEILING = 5_000;
/** Units are reserved before a call, so the free daily allowance cannot be passed even when a reply is lost. */
export async function reserveUnits(c: Ctx, units: number): Promise<boolean> {
  const w = Math.floor(c.now / DAY) * DAY; return units <= NEURON_CEILING && !!(await c.db.prepare("INSERT INTO quotas (scope,key,window,used,expires_at) VALUES ('neurons','all',?,?,?) ON CONFLICT (scope,key,window) DO UPDATE SET used=used+excluded.used WHERE used+excluded.used<=? RETURNING used").bind(w, units, w + 2 * DAY, NEURON_CEILING).first());
}
/** Every model call goes through here: opt-in, daily limits, a unit ceiling and a deadline. A null text always has a safe fallback. */
export async function runModel(c: Ctx, owner: string, optedIn: boolean, system: string, prompt: string, maxTokens: number = LIMITS.aiMaxTokens, schema?: object): Promise<{ text: string | null; reason: string | null }> {
  if (!aiReady(c.env) || !optedIn) return { text: null, reason: null };
  if (!allows(await level(c)).ai) return { text: null, reason: 'AI is paused to protect the free allowance.' };
  // Two characters per token overestimates input, so the reserved units are an upper bound for ordinary text.
  const units = Math.ceil((((prompt.length + system.length) / 2) * Number(c.env.AI_NEURONS_PER_M_INPUT) + maxTokens * Number(c.env.AI_NEURONS_PER_M_OUTPUT)) / 1e6);
  try {
    await consume(c, 'ai', owner, DAY, LIMITS.aiPerDay, 'ai'); await consume(c, 'ai_global', 'all', DAY, LIMITS.aiGlobalPerDay, 'ai');
    const r = await reserveUnits(c, units);
    if (!r) return { text: null, reason: 'Today’s AI allowance is used.' };
  } catch (e) { if (e instanceof HttpError) return { text: null, reason: 'Today’s AI allowance is used.' }; throw e; }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const out = await Promise.race([c.env.AI!.run(c.env.AI_MODEL!, { messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], max_tokens: maxTokens, temperature: 0.1, ...(schema ? { response_format: { type: 'json_schema', json_schema: schema } } : {}) }), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('deadline')), Number(c.env.AI_DEADLINE_MS) || AI_DEADLINE); })]);
    const v = (out as { response?: unknown })?.response, text = typeof v === 'string' ? v : v && typeof v === 'object' ? JSON.stringify(v) : '';
    return text && text.length <= 8000 ? { text, reason: null } : { text: null, reason: 'The AI answer did not pass checks, so rules were used.' };
  } catch { return { text: null, reason: 'The AI service did not answer in time, so rules were used.' }; } finally { if (timer !== undefined) clearTimeout(timer); }
}
export const aiOptIn = async (c: Ctx, owner: string) => !!(await one<{ x: number }>(c.db, 'SELECT (ai_opt_in=1 AND consent_version=?) AS x FROM users WHERE id=?', AI_CONSENT, owner))?.x;
export async function infer(c: Ctx, owner: string, optedIn: boolean, s: Snapshot, question?: { q: string; history: { question: string; answer: string }[] }): Promise<{ result: Diagnosis | null; reason: string | null }> {
  const prompt = JSON.stringify({ evidence: s.items.map((i) => ({ id: i.id, kind: i.kind, text: redact(i.text).text.slice(0, 500) })).slice(0, 14), severity: s.severity, state: s.lifecycle, ...(question ? { question: redact(question.q).text, recent: question.history.slice(-4).map((h) => ({ question: redact(h.question).text.slice(0, 300), answer: redact(h.answer).text.slice(0, 300) })) } : {}) }).slice(0, LIMITS.aiInputChars);
  const m = await runModel(c, owner, optedIn, SYSTEM_PROMPT, prompt, undefined, diagnosisSchema(s.items.map((i) => i.id))); if (!m.text) return { result: null, reason: m.reason };
  const result = validateModelOutput(m.text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''), s); return result ? { result, reason: null } : { result: null, reason: 'The AI answer did not pass checks, so rules were used.' };
}
