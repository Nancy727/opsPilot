import { median } from './stats';
export type SignalKind = 'incident' | 'pipeline' | 'deployment' | 'container' | 'metric' | 'alert';
export interface Signal { id: string; kind: SignalKind; at: number; title: string; monitorId: string | null; repo: string | null; sha: string | null; severity: 'critical' | 'warning' | 'info'; link: string }
export interface Related extends Signal { score: number; reasons: string[]; order: 'before' | 'after' }
const MIN = 60_000;
/** Links events that share a commit, service, declared dependency or repository. Being close in time is never enough by itself. */
export function correlate(anchor: Signal, all: readonly Signal[], deps: readonly { from: string; to: string }[], limit = 10): Related[] {
  const out: Related[] = [];
  for (const s of all) {
    if (s.id === anchor.id && s.kind === anchor.kind) continue; const gap = Math.abs(s.at - anchor.at); if (gap > 6 * 60 * MIN) continue; let link = 0; const reasons: string[] = [];
    if (s.sha && s.sha === anchor.sha) { link += 0.45; reasons.push(`Same commit ${s.sha.slice(0, 7)}`); }
    if (s.monitorId && s.monitorId === anchor.monitorId) { link += 0.25; reasons.push('Same service'); }
    else if (s.monitorId && anchor.monitorId && deps.some((d) => (d.from === anchor.monitorId && d.to === s.monitorId) || (d.from === s.monitorId && d.to === anchor.monitorId))) { link += 0.15; reasons.push('Linked by a dependency you defined'); }
    if (s.repo && s.repo === anchor.repo) { link += 0.15; reasons.push('Same repository'); }
    if (!link) continue; const m = Math.round(gap / MIN), near = gap <= 5 * MIN ? 0.3 : gap <= 15 * MIN ? 0.2 : gap <= 60 * MIN ? 0.1 : 0; reasons.push(m < 1 ? 'At the same time' : `${m < 120 ? `${m} min` : `${Math.round(m / 60)} h`} ${s.at < anchor.at ? 'earlier' : 'later'}`);
    const score = Math.round(Math.min(1, link + near) * 100) / 100; if (score >= 0.25) out.push({ ...s, score, reasons, order: s.at <= anchor.at ? 'before' : 'after' });
  }
  return out.sort((a, b) => b.score - a.score || b.at - a.at).slice(0, limit);
}
export interface Sample { ok: boolean; ms: number | null }
export interface Comparison { verdict: 'regression' | 'improved' | 'no_change' | 'insufficient'; reasons: string[]; before: { checks: number; failed: number; medianMs: number | null }; after: { checks: number; failed: number; medianMs: number | null } }
/** A regression needs two failures or a clear latency shift across at least five samples on each side. */
export function compareRelease(before: readonly Sample[], after: readonly Sample[]): Comparison {
  const side = (s: readonly Sample[]) => { const l = s.filter((x) => x.ok && x.ms !== null).map((x) => x.ms!); return { checks: s.length, failed: s.filter((x) => !x.ok).length, medianMs: l.length ? Math.round(median(l)) : null }; }, b = side(before), a = side(after), reasons: string[] = [];
  if (a.failed >= 2 && b.failed === 0) return { verdict: 'regression', reasons: [`${a.failed} of ${a.checks} checks failed after this release. None of ${b.checks} failed before it.`], before: b, after: a };
  if (before.length < 5 || after.length < 5) return { verdict: 'insufficient', reasons: [`Needs five checks on each side. There are ${b.checks} before and ${a.checks} after.`], before: b, after: a };
  if (a.failed / a.checks >= b.failed / b.checks + 0.2) reasons.push(`Failed checks rose from ${b.failed} of ${b.checks} to ${a.failed} of ${a.checks}.`);
  if (a.medianMs !== null && b.medianMs !== null && a.medianMs >= b.medianMs * 1.5 && a.medianMs - b.medianMs >= 100) reasons.push(`Median latency rose from ${b.medianMs} ms to ${a.medianMs} ms.`); if (reasons.length) return { verdict: 'regression', reasons, before: b, after: a };
  if (b.failed / b.checks >= a.failed / a.checks + 0.2) reasons.push(`Failed checks fell from ${b.failed} of ${b.checks} to ${a.failed} of ${a.checks}.`);
  if (a.medianMs !== null && b.medianMs !== null && b.medianMs >= a.medianMs * 1.5 && b.medianMs - a.medianMs >= 100) reasons.push(`Median latency fell from ${b.medianMs} ms to ${a.medianMs} ms.`); if (reasons.length) return { verdict: 'improved', reasons, before: b, after: a };
  return { verdict: 'no_change', reasons: ['Failures and median latency stayed within the normal range.'], before: b, after: a };
}
export interface RecoveryCheck { key: 'pipeline' | 'service' | 'container' | 'alerts'; label: string; state: 'passed' | 'pending' | 'failed' | 'unavailable'; detail: string }
/** The rerun's own result is one signal. "Verified" needs a second, independent one. */
export function recoveryVerdict(checks: readonly RecoveryCheck[]): { verdict: 'verified' | 'pipeline_only' | 'pending' | 'failed'; text: string } {
  const seen = checks.filter((c) => c.state !== 'unavailable'); if (seen.some((c) => c.state === 'failed')) return { verdict: 'failed', text: 'Not recovered. At least one check still fails.' };
  if (!seen.length || seen.some((c) => c.state === 'pending')) return { verdict: 'pending', text: 'Waiting for more evidence.' };
  return seen.some((c) => c.key !== 'pipeline') ? { verdict: 'verified', text: 'Recovered. The pipeline passed and independent signals agree.' } : { verdict: 'pipeline_only', text: 'The pipeline passed. Nothing independent is linked, so service recovery is not confirmed.' };
}
