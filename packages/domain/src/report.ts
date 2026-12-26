import type { Diagnosis } from './diagnosis';
export interface Report {
  title: string; service: string; environment: string; severity: string; lifecycle: string;
  firstBadAt: string; detectedAt: string; acknowledgedAt: string | null; recoveredAt: string | null; confirmedAt: string | null; durationMinutes: number | null;
  coverage: { expected: number; known: number }; cause: string | null;
  timeline: { at: string; type: string; text: string }[]; evidence: { id: string; text: string }[];
  actions: { state: string; text: string }[]; diagnosis: Diagnosis | null; prevention: string[]; fictional?: boolean;
}
const esc = (s: string) => s.replace(/([\\`*_[\]<>|])/g, '\\$1').replace(/\r?\n/g, ' ');
export function reportMarkdown(r: Report): string {
  const L: string[] = [`# ${esc(r.title)}`, ''];
  if (r.fictional) L.push('> Fictional demo data. No real service was involved.', '');
  L.push(`- Service: ${esc(r.service)} (${esc(r.environment)})`, `- Severity: ${r.severity}`, `- State: ${r.lifecycle}`, `- First failed check: ${r.firstBadAt}`, `- Detected: ${r.detectedAt}`, `- Acknowledged: ${r.acknowledgedAt ?? 'No'}`, `- First healthy check: ${r.recoveredAt ?? 'Not observed'}`, `- Recovery confirmed: ${r.confirmedAt ?? 'Not confirmed'}`,
    `- Estimated duration: ${r.durationMinutes === null ? 'Not available' : `${r.durationMinutes} minutes`}`, `- Checks recorded: ${r.coverage.known} of ${r.coverage.expected} expected`, '',
    'Times are UTC. Checks run every few minutes from one location, so the true start and end can differ by up to one interval at each end.', '',
    '## Cause', '', r.cause ? `Confirmed by owner: ${esc(r.cause)}` : 'Unknown. The owner has not confirmed a cause.', '', '## Timeline', '');
  for (const t of r.timeline) L.push(`- ${t.at} · ${esc(t.type)}: ${esc(t.text)}`);
  L.push('', '## Confirmed facts', '');
  if (r.evidence.length) for (const e of r.evidence) L.push(`- ${esc(e.text)} (${esc(e.id)})`); else L.push('- No evidence recorded.');
  L.push('', '## Hypotheses (not confirmed)', '');
  if (r.diagnosis?.hypotheses.length) for (const h of r.diagnosis.hypotheses) L.push(`- ${esc(h.text)} Missing: ${esc(h.missing)}. Evidence: ${h.evidenceIds.map(esc).join(', ') || 'none'}.`); else L.push('- None recorded.');
  L.push('', '## Actions', '');
  if (r.actions.length) for (const a of r.actions) L.push(`- ${esc(a.text)} Outcome: ${a.state}.`); else L.push('- No actions were run through OpsPilot.');
  L.push('', '## Verification', '', r.confirmedAt ? '- Two consecutive healthy scheduled checks were observed.' : '- Recovery has not been confirmed by two healthy scheduled checks.', '', '## Prevention tasks', '');
  for (const p of r.prevention.length ? r.prevention : ['Add prevention tasks after review.']) L.push(`- [ ] ${esc(p)}`);
  return L.join('\n') + '\n';
}
