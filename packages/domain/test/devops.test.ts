import { describe, expect, it } from 'vitest';
import { compareRelease, copilotIntent, correlate, pipelineDiagnosis, recoveryVerdict, validateCopilot, type Signal } from '../src';
import { readLog, repoPath, signatureOf } from '../src/logs';
import { applyEdits, editFromHint, hunkOf, importTarget, isProtected, validatePatch } from '../src/patch';
const at = (r: ReturnType<typeof readLog>) => r.locations.map((l) => [l.path, l.line, l.column]);
describe('log reading', () => {
  it('finds file and line in the formats tools print', () => {
    for (const [log, want] of [
      ['src/a.ts(12,5): error TS2322: Type x', ['src/a.ts', 12, 5]], ['/home/runner/work/app/app/src/b.tsx:7:3 - error TS1005', ['src/b.tsx', 7, 3]], ['  File "/home/runner/work/x/x/api/views.py", line 31, in get\nValueError: bad', ['api/views.py', 31, null]],
      ['./cmd/main.go:14:2: undefined: foo', ['cmd/main.go', 14, 2]], ['error[E0425]: x\n  --> src/main.rs:9:5', ['src/main.rs', 9, 5]], ['/home/runner/work/x/x/src/ui.jsx\n  12:7  error  Unexpected var  no-var', ['src/ui.jsx', 12, 7]], ['/var/jenkins_home/workspace/shop/src/pay.js:3:1: boom', ['src/pay.js', 3, 1]], ['tests/test_a.py:44: AssertionError', ['tests/test_a.py', 44, null]],
    ] as const) expect([log, at(readLog(log))[0]]).toEqual([log, want]);
  });
  it('never reports dependency, system or escaping paths', () => { for (const p of ['node_modules/x/i.js', '/usr/lib/python3/a.py', '../../etc/a.py', 'node:internal/a.js', '/etc/x.py', '/home/runner/work/a/a/node_modules/.pnpm/x/i.js']) expect([p, repoPath(p)]).toEqual([p, null]); });
  it('picks the real error over the exit-code line, strips noise and redacts', () => {
    const r = readLog(['2026-01-15T10:00:00.0000000Z ok', '2026-01-15T10:00:01.0000000Z DATABASE_PASSWORD=hunter2hunter2', "2026-01-15T10:00:02.0000000Z \u001b[31mTypeError: x is not a function\u001b[0m", '2026-01-15T10:00:03.0000000Z ##[error]Process completed with exit code 1.'].join('\n'));
    expect([r.errorLine, r.errorText]).toEqual([3, 'TypeError: x is not a function']); expect(r.excerpt).not.toMatch(/hunter2|\u001b|2026-01-15/); expect(r.redactions).toBe(1);
  });
  it('says nothing when there is nothing', () => { const r = readLog('all good\nbye'); expect([r.errorLine, r.errorText, r.locations, r.hints, r.signature]).toEqual([null, null, [], [], null]); expect(pipelineDiagnosis({ name: 'CI', provider: 'github', stage: null, step: null, errorText: null, findings: [], locations: [], items: [], contributors: [] }).summary).toContain('no recognised error line'); });
  it('gives the same signature to the same failure', () => { expect(signatureOf('Timeout after 5013 ms at 0a1b2c3d4e')).toBe(signatureOf('Timeout after 881 ms at ffee00112233')); expect(signatureOf('A failed')).not.toBe(signatureOf('B failed')); });
  it('reads the Jenkins stage and stays quick on hostile input', () => { expect(readLog('[Pipeline] { (Build)\nok\n[Pipeline] { (Test)\nError: nope\n[Pipeline] { (Deploy)').stage).toBe('Test'); const t = performance.now(); readLog('a'.repeat(95_000)); readLog(`${'x/'.repeat(900)}\n`.repeat(50)); readLog('error '.repeat(15_000)); expect(performance.now() - t).toBeLessThan(1500); });
});
describe('code changes', () => {
  const src = "import { a } from './Utils';\nlet total = 1;\r\nconst b = order.totl;\n";
  it('applies only what the tool said, and only when the line still matches', () => {
    const h = readLog("src/x.ts(3,17): error TS2551: Property 'totl' does not exist on type 'O'. Did you mean 'total'?").hints[0]!, e = editFromHint(h, src)!; expect(e.after).toEqual(['const b = order.total;']); expect(applyEdits(src, [e])).toContain('order.total;'); expect(applyEdits(src.replace('totl', 'sum'), [e])).toBeNull(); expect(editFromHint({ ...h, line: 1 }, src)).toBeNull();
    const k = readLog("src/x.ts\n  2:5  error  'total' is never reassigned. Use 'const' instead  prefer-const").hints[0]!; expect(editFromHint(k, src)!.after).toEqual(['const total = 1;\r']);
    const m = readLog("src/x.ts(1,19): error TS2307: Cannot find module './Utils' or its corresponding type declarations.").hints[0]!; expect(importTarget(m.path, m.from)).toEqual({ dir: 'src', base: 'Utils' }); expect(editFromHint(m, src, ['utils.ts', 'x.ts'])!.after).toEqual(["import { a } from './utils';"]); expect(editFromHint(m, src, ['utile.ts'])).toBeNull(); expect(editFromHint(m, src, ['utils.ts', 'UTILS.js'])).toBeNull();
    const py = readLog('Traceback (most recent call last):\n  File "app/m.py", line 2, in <module>\nNameError: name \'pritn\' is not defined. Did you mean: \'print\'?').hints[0]!; expect([py.path, py.line, py.to]).toEqual(['app/m.py', 2, 'print']);
  });
  it('protects workflows, lockfiles and secrets', () => { for (const p of ['.github/workflows/ci.yml', 'pnpm-lock.yaml', '.env', 'a/.env.local', 'Jenkinsfile', '../x.ts', '/etc/a']) expect([p, isProtected(p)]).toEqual([p, true]); expect(isProtected('src/env.ts')).toBe(false); });
  it('accepts a model patch only when it is exact, small and honest', () => {
    const f = new Map([['src/x.ts', src]]), j = (edits: unknown, rationale = 'r') => JSON.stringify({ rationale, edits }); const ok = validatePatch(j([{ path: 'src/x.ts', find: 'order.totl', replace: 'order.total' }]), f)!; expect(applyEdits(src, ok.edits)).toBe(src.replace('totl', 'total'));
    for (const e of [[{ path: 'src/y.ts', find: 'a', replace: 'b' }], [{ path: 'src/x.ts', find: 'missing', replace: 'b' }], [{ path: 'src/x.ts', find: 'o', replace: 'b' }], [], [{ path: 'src/x.ts', find: 'let total', replace: '// @ts-ignore\nlet total' }], [{ path: 'src/x.ts', find: 'let total = 1;', replace: "let password = 'hunter2hunter2';" }]]) expect([e, validatePatch(j(e), f)]).toEqual([e, null]); expect(validatePatch('nope', f)).toBeNull();
    expect(hunkOf(src, ok.edits[0]!)).toMatchObject({ startLine: 3, above: ["import { a } from './Utils';", 'let total = 1;'], before: ['const b = order.totl;'], after: ['const b = order.total;'] });
  });
});
describe('correlation, regression and recovery', () => {
  const s = (o: Partial<Signal>): Signal => ({ id: 'a', kind: 'pipeline', at: 1e12, title: 't', monitorId: null, repo: null, sha: null, severity: 'info', link: '', ...o });
  it('never links on time alone', () => { const a = s({ monitorId: 'm1', sha: 'x'.repeat(40) }); expect(correlate(a, [s({ id: 'b', kind: 'alert' })], [])).toEqual([]); const r = correlate(a, [s({ id: 'c', kind: 'deployment', at: 1e12 - 60_000, sha: 'x'.repeat(40), monitorId: 'm1' }), s({ id: 'd', kind: 'incident', at: 1e12 + 120_000, monitorId: 'm2' })], [{ from: 'm1', to: 'm2' }]); expect(r.map((x) => [x.id, x.order])).toEqual([['c', 'before'], ['d', 'after']]); expect(r[0]!.reasons).toContain('Same commit xxxxxxx'); });
  it('needs samples or clear failures to call a regression', () => { const g = (n: number, ms: number) => Array(n).fill({ ok: true, ms }), bad = { ok: false, ms: null }; expect(compareRelease(g(6, 200), g(6, 520)).verdict).toBe('regression'); expect(compareRelease(g(6, 200), [bad, bad]).verdict).toBe('regression'); expect(compareRelease(g(6, 200), g(3, 900)).verdict).toBe('insufficient'); expect(compareRelease(g(6, 200), g(6, 240)).verdict).toBe('no_change'); expect(compareRelease(g(6, 900), g(6, 200)).verdict).toBe('improved'); });
  it('does not call a green pipeline a recovered service', () => { const c = (key: 'pipeline' | 'service', state: 'passed' | 'pending' | 'failed' | 'unavailable') => ({ key, label: key, state, detail: '' }); expect(recoveryVerdict([c('pipeline', 'passed'), c('service', 'unavailable')]).verdict).toBe('pipeline_only'); expect(recoveryVerdict([c('pipeline', 'passed'), c('service', 'pending')]).verdict).toBe('pending'); expect(recoveryVerdict([c('pipeline', 'passed'), c('service', 'passed')]).verdict).toBe('verified'); expect(recoveryVerdict([c('pipeline', 'passed'), c('service', 'failed')]).verdict).toBe('failed'); });
});
describe('Copilot', () => {
  it.each([['What is failing right now?', 'failing'], ['why did the build break', 'why'], ['Why did it fail?', 'why'], ['how do I fix it?', 'fix'], ['Have we seen this before?', 'similar'], ['anything similar in history?', 'similar'], ['has it recovered', 'recovery'], ['what was deployed recently', 'deploys'], ['are my containers ok', 'containers'], ['memory usage', 'metrics'], ['any grafana alerts firing', 'alerts'], ['how do I connect jenkins', 'connect'], ['tell me a joke', 'other']])('%s → %s', (q, k) => expect(copilotIntent(q)).toBe(k));
  it('rejects answers with invented numbers or sources', () => { const ev = [{ id: 's1', text: 'CI failed at line 5' }], j = (answer: string, evidenceIds: string[]) => JSON.stringify({ answer, evidenceIds }); expect(validateCopilot(j('Line 5 failed', ['s1']), ev, '')).toBeTruthy(); expect(validateCopilot(j('Line 6 failed', ['s1']), ev, '')).toBeNull(); expect(validateCopilot(j('x', ['s9']), ev, '')).toBeNull(); expect(validateCopilot(j('x', []), ev, '')).toBeNull(); });
});
