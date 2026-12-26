import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { baseline, chunk, rank, type Candidate } from '../src';
type D = [id: string, title: string, body: string, signature: string | null, monitor: string | null, verified: boolean];
const docs: D[] = [
  ['queue', 'Restore QUEUE_URL', '# Fix\nThe worker returned HTTP 500 because environment variable QUEUE_URL was missing. Set it in the host settings and restart.', 'http_500', 'worker', true],
  ['pool', 'Postgres connection pool exhausted', '# Symptom\nToo many clients already and timeouts. Lower pool size to 10 and release connections in finally.', 'timeout', 'api', true],
  ['cold', 'Cold start on free instance', '# Symptom\nFirst request after idle takes 40 seconds. Expect a timeout, then recovery. Do not add keep alive traffic.', 'timeout', 'web', false],
  ['cors', 'CORS after domain change', '# Fix\nAdd the new frontend origin to the API allowlist. Preflight OPTIONS returned 403.', null, 'api', false],
  ['migrate', 'Failed database migration', '# Steps\nRelation does not exist after deploy. Run the pending migration, then restart. Roll back the release if it fails.', 'http_500', 'api', true],
  ['health', 'Health route renamed', '# Fix\nThe path /healthz became /health in release 12, so checks returned HTTP 404.', 'http_404', 'api', true],
  ['memory', 'Heap out of memory in image resize', '# Fix\nExit code 137 during thumbnail generation. Stream the file and cap concurrency to 2.', 'http_502', 'worker', true],
  ['cert', 'TLS certificate renewal', '# Steps\nCustom domain certificate expired. Trigger renewal in the dashboard and wait for DNS validation.', null, null, false],
  ['slow', 'Slow storefront query', '# Fix\nMissing index on orders.customer_id made p95 latency jump. Added the index concurrently.', 'latency', 'web', true],
  ['redirect', 'Trailing slash redirect', '# Fix\nHealth URL answered 308 because of a trailing slash rule. Point the monitor at the final path.', 'redirect', 'web', true],
];
const cands: Candidate[] = docs.flatMap(([id, title, body, signature, monitorId, verified]) => chunk(body).map((text, i) => ({ chunkId: `${id}-${i}`, documentId: id, title, text, signature, monitorId, verified, updatedAt: 0 })));
const qs: [text: string, fingerprint: string | null, monitor: string | null, want: string | null][] = [
  ['missing environment variable QUEUE_URL', 'http_500', 'worker', 'queue'], ['QUEUE_URL not set', null, null, 'queue'], ['worker HTTP 500 after restart', 'http_500', 'worker', 'queue'], ['too many clients postgres', 'timeout', 'api', 'pool'], ['connection pool exhausted', null, 'api', 'pool'],
  ['first request after idle is slow', 'timeout', 'web', 'cold'], ['cold start timeout', null, 'web', 'cold'], ['CORS preflight OPTIONS 403', null, 'api', 'cors'], ['relation does not exist', 'http_500', 'api', 'migrate'], ['pending migration after deploy', null, 'api', 'migrate'],
  ['health path 404', 'http_404', 'api', 'health'], ['healthz renamed', null, null, 'health'], ['exit code 137 thumbnail', 'http_502', 'worker', 'memory'], ['heap out of memory', null, 'worker', 'memory'], ['certificate expired renewal', null, null, 'cert'], ['p95 latency jump orders index', 'latency', 'web', 'slow'], ['missing index', null, 'web', 'slow'], ['308 trailing slash', 'redirect', 'web', 'redirect'], ['DNS validation dashboard', null, null, 'cert'], ['my instance keeps falling asleep', null, 'web', 'cold'],
  ['websocket disconnects every minute', null, 'api', null], ['stripe webhook signature invalid', null, null, null], ['kafka consumer lag', null, 'worker', null], ['python wheel build fails on arm', null, null, null], ['email not delivered', 'http_503', 'worker', null], ['restart', null, null, null],
];
it('reports retrieval quality on labelled synthetic queries', () => {
  const rows = qs.map(([text, fingerprint, monitorId, want]) => { const got = rank({ text, fingerprint, monitorId }, cands).map((m) => m.documentId); return { query: text, want, got, ok: want ? got.includes(want) : got.length === 0 }; }), pos = rows.filter((r) => r.want), neg = rows.filter((r) => !r.want);
  const out = { data: 'synthetic, labelled by hand', queries: rows.length, answerable: pos.length, noAnswer: neg.length, recallAt3: Math.round((pos.filter((r) => r.ok).length / pos.length) * 1000) / 1000, falseMatchQueries: neg.filter((r) => !r.ok).length, irrelevantResultsOnAnswerable: pos.reduce((n, r) => n + r.got.filter((g) => g !== r.want).length, 0), failures: rows.filter((r) => !r.ok) };
  writeFileSync(new URL('../../../docs/reports/retrieval.json', import.meta.url), JSON.stringify(out, null, 2) + '\n'); expect(out.recallAt3).toBeGreaterThanOrEqual(0.8);
});
it('matches the Python copy of the detection rule', () => { for (const c of JSON.parse(readFileSync(new URL('../../../ml/parity.json', import.meta.url), 'utf8')) as { history: number[]; threshold: number }[]) expect(baseline(c.history).threshold).toBeCloseTo(c.threshold, 6); });
