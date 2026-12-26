import { reportMarkdown, type Report } from '@opspilot/domain';
import { Button, Card } from '@opspilot/ui';
import { Download, Printer } from 'lucide-react';
import { download, Time, words } from '../lib/format';
export function ReportView({ r }: { r: Report }) {
  const slug = r.service.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'incident';
  return <Card as="article" className="grid gap-5"><div className="no-print flex flex-wrap gap-3"><Button tone="primary" onClick={() => download(`postmortem-${slug}.md`, reportMarkdown(r), 'text/markdown')}><Download aria-hidden size={16} />Download Markdown</Button><Button onClick={() => window.print()}><Printer aria-hidden size={16} />Print or save as PDF</Button></div>
    <h2 className="text-2xl font-bold">{r.title}</h2>{r.fictional && <p className="font-semibold">Fictional demo data. No real service was involved.</p>}
    <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-4 gap-y-2 text-sm">{([['Severity', words(r.severity)], ['State', words(r.lifecycle)], ['First failed check', <Time key="a" iso={r.firstBadAt} />], ['Detected', <Time key="b" iso={r.detectedAt} />], ['First healthy check', <Time key="c" iso={r.recoveredAt} />], ['Recovery confirmed', <Time key="d" iso={r.confirmedAt} />], ['Estimated duration', r.durationMinutes === null ? 'Not available' : `${r.durationMinutes} minutes`], ['Checks recorded', `${r.coverage.known} of ${r.coverage.expected} expected`]] as const).map(([k, v]) => <div key={k as string} className="contents"><dt className="text-ink-2">{k}</dt><dd>{v}</dd></div>)}</dl>
    <p className="text-sm text-ink-2">Checks run every few minutes from one location, so the true start and end can differ by up to one interval at each end.</p>
    <section><h3 className="text-xl font-semibold">Cause</h3><p>{r.cause ? `Confirmed by owner: ${r.cause}` : 'Unknown. The owner has not confirmed a cause.'}</p></section>
    <section><h3 className="text-xl font-semibold">Timeline</h3><ol className="mt-2 grid gap-2">{r.timeline.map((t, i) => <li key={i} className="grid gap-x-4 sm:grid-cols-[13rem_minmax(0,1fr)]"><span className="text-sm text-ink-2"><Time iso={t.at} /></span><span className="whitespace-pre-wrap">{t.text}</span></li>)}</ol></section>
    <section><h3 className="text-xl font-semibold">Confirmed facts</h3>{r.evidence.length ? <ul className="mt-2 list-disc pl-5">{r.evidence.map((e) => <li key={e.id} className="whitespace-pre-wrap">{e.text}</li>)}</ul> : <p>No evidence recorded.</p>}</section>
    <section><h3 className="text-xl font-semibold">Hypotheses, not confirmed</h3>{r.diagnosis?.hypotheses.length ? <ul className="mt-2 list-disc pl-5">{r.diagnosis.hypotheses.map((h, i) => <li key={i}>{h.text} <span className="text-ink-2">Missing: {h.missing}.</span></li>)}</ul> : <p>None recorded.</p>}</section>
    <section><h3 className="text-xl font-semibold">Actions</h3>{r.actions.length ? <ul className="mt-2 list-disc pl-5">{r.actions.map((a, i) => <li key={i}>{a.text} Outcome: {a.state}.</li>)}</ul> : <p>No actions were run through OpsPilot.</p>}</section>
    <section><h3 className="text-xl font-semibold">Verification</h3><p>{r.confirmedAt ? 'Two consecutive healthy scheduled checks were observed.' : 'Recovery has not been confirmed by two healthy scheduled checks.'}</p></section>
    <section><h3 className="text-xl font-semibold">Prevention tasks</h3>{r.prevention.length ? <ul className="mt-2 list-disc pl-5">{r.prevention.map((p, i) => <li key={i}>{p}</li>)}</ul> : <p>None added yet.</p>}</section></Card>;
}
