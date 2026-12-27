import { COPILOT_PROMPT, copilotSchema, KNOWLEDGE, rank, validateCopilot, type Candidate } from '@opspilot/domain';
import { classifyFailure, KINDS } from '@opspilot/domain/classify';
import { readLog } from '@opspilot/domain/logs';
import { runModel } from './ai';
import { cosine, embed, embedReady } from './embed';
import type { H } from './router';
import { memoryLimit } from './quota';
import samples from './samples.json';
import { sha256 } from './util';
/** The public page. It uses the same model, search and checks as the workspace, over sample runbooks, and stores nothing. */
let vectors: { model: string; v: string[] } | null = null;
export const resetSamples = () => { vectors = null; };
export async function explainPublic(c: H, text: string) {
  memoryLimit(`try:${await sha256(c.ip)}`, c.now, 5); const t0 = c.deps.now(), log = readLog(text), kind = classifyFailure(log.excerpt), found = log.findings.find((f) => !['build_failed', 'python_traceback'].includes(f.signature)), loc = log.locations[0] ?? null, line = log.errorText ?? log.excerpt.split('\n')[0]!.slice(0, 300), bare = line.replace(/\S*\[redacted[^\]]*\]/gi, '').trim(), ask = [bare, found?.title].filter(Boolean).join('. ');
  let sem: number[] | null = null;
  if (embedReady(c.env)) {
    const m = c.env.EMBED_MODEL!; if (vectors?.model !== m) { const v = await embed(c, samples.map((s) => `${s.title}\n${s.text}`)); if (v) vectors = { model: m, v }; }
    const q = vectors ? await embed(c, [ask]) : null; if (q?.[0] && vectors) sem = vectors.v.map((x) => cosine(q[0]!, x));
  }
  const hits = rank({ text: bare, fromLog: true }, samples.map((s, i): Candidate => ({ chunkId: s.id, documentId: s.id, title: s.title, text: s.text, signature: null, monitorId: null, verified: false, updatedAt: 0, semantic: sem ? sem[i]! : null }))).slice(0, KNOWLEDGE.results);
  const steps = found ? [found.fix, ...found.checks] : kind ? KINDS[kind.kind].checks : ['Find the first error in the log, not the last.'], facts = [`The log reports: ${line}`, found ? found.explanation : '', kind?.sure ? `The failure model reads this as: ${kind.label.toLowerCase()} (${Math.round(kind.probability * 100)}%).` : '', loc ? `It points to ${loc.path}, line ${loc.line}.` : '', `Next: ${steps[0]}`].filter(Boolean).join('\n');
  const ev = [{ id: 'log', text: log.excerpt.slice(0, 1500) }, { id: 'facts', text: facts }, ...hits.map((h) => ({ id: h.documentId, text: `Runbook “${h.title}”: ${h.excerpt}` }))];
  // Pressing the button on the page is the consent for this one text. The daily limits are shared by all visitors.
  const m = await runModel(c, 'public', true, COPILOT_PROMPT, JSON.stringify({ question: 'Why did this fail, and what should I do first?', evidence: ev }), 380, copilotSchema(ev.map((e) => e.id))), v = m.text ? validateCopilot(m.text, ev, '') : null;
  return { errorText: log.errorText, kind: kind && { label: kind.label, probability: kind.probability, sure: kind.sure }, location: loc && { path: loc.path, line: loc.line }, redactions: log.redactions, runbooks: hits.map((h) => ({ id: h.documentId, title: h.title, excerpt: h.excerpt.slice(0, 260), score: h.score, meaning: Math.round(h.components.meaning * 200) / 100, cited: !!v?.ids.includes(h.documentId) })), search: sem ? ('meaning' as const) : ('words' as const), answer: v ? v.answer : facts, engine: v ? ('ai' as const) : ('rules' as const), note: v ? null : m.text ? 'The AI answer did not match the evidence, so this answer comes from rules.' : (m.reason ?? 'No language model is connected here, so this answer comes from rules.'), model: v ? c.env.AI_MODEL!.split('/').pop()! : null, milliseconds: Math.max(0, c.deps.now() - t0) };
}
