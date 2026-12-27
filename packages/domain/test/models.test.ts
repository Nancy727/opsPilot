import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classifyFailure } from '../src/classify';
import { diagnosisSchema, pipelineDiagnosis, rank, type Candidate } from '../src';
import { SLOWDOWN, slowdown, slowdownProbability, usualForThisTime } from '../src/slowdown';
const read = (f: string) => JSON.parse(readFileSync(new URL(`../../../ml/${f}`, import.meta.url), 'utf8'));
describe('Trained models give the same answers here as in training', () => {
  it('slowdown model', () => { for (const c of read('slowdown.parity.json') as { history: number[]; latency: number; probability: number }[]) expect(slowdownProbability(c.history, c.latency)).toBeCloseTo(c.probability, 3); });
  it('failure model', () => { for (const c of read('failures.parity.json') as { text: string; label: string; probability: number }[]) { const k = classifyFailure(c.text)!; expect(k.kind).toBe(c.label); expect(k.probability).toBeCloseTo(c.probability, 2); } });
  it('the recorded scores beat the methods they replace', () => {
    const s = read('slowdown.results.json'), f = read('failures.results.json'), r = read('rag/results.json');
    expect(s.simulated_total.model.episodes_caught).toBeGreaterThan(s.simulated_total.rule.episodes_caught); expect(s.real.total.model.caught).toBeGreaterThan(s.real.total.rule.caught); expect(s.real.total.model.false_alarms).toBeLessThanOrEqual(s.real.total.rule.false_alarms);
    expect(f.accuracy_on_tools_never_seen).toBeGreaterThan(0.6); expect(r.scored.combined.top3).toBeGreaterThan(0.75); expect(r.scored.combined.falseAnswers).toBeLessThan(0.1);
  });
});
describe('Slowdown model limits', () => {
  const steady = Array.from({ length: 60 }, (_, i) => 200 + (i % 7) * 3);
  it('sees a rise the threshold misses, and ignores small or short histories', () => { expect(slowdown([...steady.slice(2), 330, 335], 340)?.probability).toBeGreaterThan(SLOWDOWN.level); expect(slowdown(steady, 240)).toBeNull(); expect(slowdown(steady.slice(0, 40), 900)).toBeNull(); });
  it('does not call a daily pattern a slowdown', () => { expect(usualForThisTime(330, [310, 320, 325, 318, 322])).toBe(true); expect(usualForThisTime(330, [200, 205, 210, 206, 201])).toBe(false); expect(usualForThisTime(330, [310])).toBe(false); });
});
describe('Failure kinds', () => {
  it('says so when it is not sure', () => { expect(classifyFailure('hello world')).toBeNull(); const k = classifyFailure('something odd happened: unexpected state while processing the batch')!; expect(k === null || !k.sure || k.probability >= 0.7).toBe(true); });
  it('reaches the explanation only without a recognised rule', () => { const base = { name: 'CI', provider: 'github' as const, stage: null, step: null, errorText: 'x', locations: [], items: [{ id: 'log-1', kind: 'excerpt' as const, text: 'x', at: 0 }, { id: 'doc-1', kind: 'knowledge' as const, text: 'Runbook', at: 0 }], contributors: [], kind: { label: 'Failing test', probability: 0.9, checks: ['Run the first failing test on its own.'] } }, d = pipelineDiagnosis({ ...base, findings: [] }); expect(d.hypotheses[0]!.text).toContain('90% confident'); expect(d.nextChecks).toContain('Run the first failing test on its own.'); expect(d.hypotheses.some((h) => h.evidenceIds[0] === 'doc-1')).toBe(true); expect(d.facts.some((f) => f.evidenceIds[0] === 'doc-1')).toBe(false); });
});
describe('Search by meaning', () => {
  const doc = (id: string, title: string, text: string, semantic: number | null): Candidate => ({ chunkId: id, documentId: id, title, text, signature: null, monitorId: null, verified: false, updatedAt: 0, semantic });
  it('finds a runbook that shares no word with the question, and nothing for an unrelated one', () => { expect(rank({ text: 'my instance keeps falling asleep' }, [doc('a', 'Cold start', 'The first request is slow after idle time.', 0.45), doc('b', 'Certificates', 'Renew TLS.', 0.05)]).map((m) => m.documentId)).toEqual(['a']); expect(rank({ text: 'bake bread' }, [doc('a', 'Cold start', 'Slow after idle.', 0.08)])).toEqual([]); });
  it('still works on words alone', () => { const d = [doc('a', 'Queue backlog', 'Scale consumers when messages wait.', null), doc('b', 'Certificates', 'Renew TLS with certbot.', null)]; expect(rank({ text: 'messages waiting in the queue for a long time' }, d)[0]!.documentId).toBe('a'); });
});
it('the answer schema lets the model cite only real evidence', () => { const s = JSON.stringify(diagnosisSchema(['log-1', 'doc-1'])); expect(s).toContain('"enum":["log-1","doc-1"]'); });
