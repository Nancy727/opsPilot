import { classifyFailure } from '@opspilot/domain/classify';
import { redact } from '@opspilot/domain/redact';
import type { Explanation } from '@opspilot/contracts';
import { Button, Card, Notice, Textarea } from '@opspilot/ui';
import { useDeferredValue, useMemo, useState } from 'react';
import { Link } from 'react-router';
import failures from '../../../../ml/failures.results.json';
import search from '../../../../ml/rag/results.json';
import slowdown from '../../../../ml/slowdown.results.json';
import { Act, Failure, PageHead } from '../components/common';
import { useSend } from '../lib/api';
import samples from '../lib/failure-samples.json';
const pc = (n: number) => `${Math.floor(n * 100 + 0.499)}%`, sure = failures.by_confidence.find((x) => x.level === failures.level)!, slow = slowdown.simulated_total;
/** The numbers come straight from the evaluation files, so this page cannot drift from them. */
const SCORES = [
  ['Failure model', pc(failures.accuracy), `right on ${failures.examples} real tool logs it had not seen, and ${pc(sure.correct)} on the ${pc(sure.answers)} where it is confident. Guessing gets ${pc(failures.guess_baseline)}.`],
  ['Runbook search', pc(search.scored.combined.top3), `of held-back questions find the right runbook in the top three. Matching words alone finds ${pc(search.scored.words.top3)}.`],
  ['Slowdown model', `${slow.model.episodes_caught} of ${slow.model.episodes}`, `simulated slowdowns caught. A fixed threshold catches ${slow.rule.episodes_caught}.`],
] as const;
function Result({ d }: { d: Explanation }) {
  return <Card id="ai-answer" aria-live="polite"><h2 className="text-xl font-semibold">{d.engine === 'ai' ? 'Explained by the language model' : 'Explained by rules'}</h2><p className="mt-3 whitespace-pre-line">{d.answer}</p>{d.note && <div className="mt-3"><Notice>{d.note}</Notice></div>}
    <h3 className="mt-5 font-semibold">Runbooks it was given</h3>{d.runbooks.length ? <ul className="mt-1 grid gap-3">{d.runbooks.map((r) => <li key={r.id}><p className="font-semibold">{r.title}{r.cited && <span className="ml-2 rounded-control bg-healthy-bg px-2 py-0.5 text-sm font-semibold">Cited</span>}</p><p className="text-sm">{r.excerpt}</p><p className="text-sm text-ink-2">{d.search === 'meaning' ? `Match by meaning: ${pc(r.meaning)}` : 'Matched by words'}</p></li>)}</ul> : <p className="text-ink-2">No sample runbook is close enough, so none was used.</p>}
    <p className="mt-5 text-sm text-ink-2">{[d.location && `Points to ${d.location.path}, line ${d.location.line}`, d.redactions > 0 && `${d.redactions} possible secrets removed first`, d.model && `Model: ${d.model}`, `${(d.milliseconds / 1000).toFixed(1)} s`].filter(Boolean).join('. ')}.</p></Card>;
}
export default function TryAi() {
  const [text, setText] = useState(samples[0]!.text), late = useDeferredValue(text), kind = useMemo(() => (late.trim() ? classifyFailure(redact(late.slice(-8000)).text) : null), [late]), ex = useSend('POST /public/explain'), put = (t: string) => { setText(t); ex.reset(); };
  return <div className="py-6"><PageHead title="Try the AI" sub="Paste a failed build or a crash. A trained model names the failure, search finds a matching runbook, and a language model explains it from that evidence." />
    <div className="grid gap-5 lg:grid-cols-2"><Card id="try-ai" as="form" className="grid content-start gap-4" onSubmit={(e) => { e.preventDefault(); ex.mutate({ body: { text: redact(text).text.slice(-8000) } }); }}><div className="flex flex-wrap gap-2" role="group" aria-label="Real failures to try">{samples.map((s) => <Button key={s.name} aria-pressed={text === s.text} tone={text === s.text ? 'primary' : 'secondary'} onClick={() => put(s.text)}>{s.name}</Button>)}</div><Textarea label="Failure log" rows={13} spellCheck={false} className="log" value={text} onChange={(e) => put(e.target.value)} hint="The last 8,000 characters are used." />
      <section aria-label="Instant result" className="rounded-control bg-page p-4"><h2 className="font-semibold">Kind of failure</h2><p className="mt-1 text-xl font-semibold">{kind ? (kind.sure ? kind.label : 'Not clear') : 'Not enough text yet'}</p>{kind && <p className="text-sm text-ink-2">{kind.sure ? `${pc(kind.probability)} confident, from words such as ${kind.because.map((w) => `“${w}”`).join(', ')}.` : `The closest match is ${kind.label.toLowerCase()}, at only ${pc(kind.probability)}.`} The trained model runs in this browser.</p>}</section>
      <div><Act type="submit" busy={ex.isPending} disabled={text.trim().length < 10}>Explain it with AI</Act><p className="mt-2 text-sm text-ink-2">This sends the text to the server and its language model, after common secret formats are removed. It is not stored.</p></div></Card>
      <div className="grid content-start gap-5">{ex.error && <Failure error={ex.error} />}{ex.data && <Result d={ex.data} />}<Card><h2 className="text-xl font-semibold">How well it works</h2><dl className="mt-3 grid gap-4">{SCORES.map(([t, n, x]) => <div key={t}><dt className="font-semibold">{t}</dt><dd><span className="text-2xl font-bold">{n}</span> <span className="text-ink-2">{x}</span></dd></div>)}</dl><p className="mt-4 text-sm text-ink-2">The language model may only cite the evidence it was given. An answer with an unknown source or an invented number is thrown away, and rules answer instead. <a href="https://github.com/Nancy727/opsPilot/tree/main/ml" target="_blank" rel="noreferrer noopener">See how this was measured</a></p></Card></div></div>
    <p className="mt-8">See it inside the product: <Link to="/demo">replay an incident</Link>.</p></div>;
}
