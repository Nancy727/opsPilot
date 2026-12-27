import { AI_CONSENT, routes } from '@opspilot/contracts';
import { DAY, HOUR, MINUTE } from '@opspilot/domain';
import { describe, expect, it, vi } from 'vitest';
import { signedHook } from '../dev/fixtures';
import { claim, purgeAccounts, retention, rollup } from '../src/scheduler';
import { recordScheduled } from '../src/monitoring';
import { probe } from '../src/probe';
import { COST } from '../src/quota';
import { allHandlers } from '../src/app';
import type { Ctx } from '../src/env';
import { count, db, harness, T0 } from './helpers';

const DISCORD = `https://discord.com/api/webhooks/123456789012345678/${'x'.repeat(68)}`;
const ctx = (h: Awaited<ReturnType<typeof harness>>): Ctx => ({ env: h.env, deps: h.w.deps(), db, now: h.w.now() });

describe('A01 production guard and HTTP contract', () => {
  it('rejects development switches', async () => {
    for (const o of [{ LOCAL_AUTH: '1', ENVIRONMENT: 'production' }, { FIXTURE_TRANSPORT: '1', ENVIRONMENT: 'production' }, {}]) { const h = await harness(o, true); expect((await h.call(null, 'GET', '/health')).status).toBe(503); }
    expect((await (await harness({ ENVIRONMENT: 'production' }, true)).call(null, 'GET', '/health')).data).toEqual({ status: 'ok' });
  });
  it('implements every contract route and needs a session for each private one', async () => {
    const h = await harness(); expect(Object.keys(allHandlers).sort()).toEqual(Object.keys(routes).sort());
    for (const [k, d] of Object.entries(routes)) if (d.auth === 'owner') { const [m, p] = k.split(' ') as [string, string]; expect([k, (await h.call(null, m, p.replace(/:\w+/g, 'abcdefgh12'))).status]).toEqual([k, 401]); }
  });
  it('validates origin, body, idempotency and size', async () => {
    const h = await harness(), t = await h.login();
    expect((await h.call(t, 'GET', '/me', undefined, { origin: 'https://evil.test' })).status).toBe(403);
    const u = await h.call(t, 'POST', '/boards', { name: 'a', ownerId: 'x' }); expect([u.status, u.error!.fieldErrors]).toEqual([400, { ownerId: expect.any(String) }]);
    expect((await h.call(t, 'POST', '/boards', { name: 'a' }, { 'idempotency-key': '' })).error!.code).toBe('idempotency_required');
    const k = { 'idempotency-key': 'same-key-123' }, a = await h.call(t, 'POST', '/boards', { name: 'a' }, k), b = await h.call(t, 'POST', '/boards', { name: 'a' }, k); expect(b.data).toEqual(a.data); expect(await count('SELECT COUNT(*) AS n FROM boards')).toBe(1);
    expect((await h.call(t, 'POST', '/boards', { name: 'b' }, k)).status).toBe(409);
    expect((await h.call(t, 'POST', '/documents', { title: 'x', body: 'y'.repeat(70_000) })).status).toBe(413);
    const r = await h.call(t, 'GET', '/me'); expect(r.headers.get('cache-control')).toBe('no-store'); expect(r.headers.get('access-control-allow-origin')).toBe('https://app.test');
  });
  it('limits mutations with a reset time', async () => { const h = await harness(), t = await h.login(); let last; for (let i = 0; i < 11; i++) last = await h.call(t, 'PATCH', '/me', { alertLabel: 'alias' }, { 'x-keep-quota': '1' }); expect(last!.status).toBe(429); expect(Number(last!.headers.get('retry-after'))).toBeGreaterThan(0); });
});

describe('A03 sign-in', () => {
  it('uses PKCE, no scope and a protected cookie', async () => { const h = await harness(), s = await h.startLogin(), u = new URL(s.location); expect(u.searchParams.get('code_challenge_method')).toBe('S256'); expect(u.searchParams.has('scope')).toBe(false); expect(s.setCookie).toMatch(/^__Host-.*Secure; HttpOnly; SameSite=Lax/); });
  it('fails safely on cancel, wrong state, foreign browser and replay', async () => {
    const h = await harness(); let s = await h.startLogin(); expect(await h.callback(s.state, s.cookie, 'error=access_denied')).toContain('#error=cancelled');
    s = await h.startLogin(); expect(await h.callback('wrong', s.cookie)).toContain('#error=expired'); expect(await h.callback(s.state, '__Host-opspilot_flow=other')).toContain('#error=expired');
    s = await h.startLogin(); expect(await h.callback(s.state, s.cookie)).toContain('#handoff='); expect(await h.callback(s.state, s.cookie)).toContain('#error=expired');
    s = await h.startLogin(); h.w.time! += 11 * MINUTE; expect(await h.callback(s.state, s.cookie)).toContain('#error=expired');
  });
  it('redeems a handoff once, with its verifier, inside 60 seconds', async () => {
    const h = await harness(), go = async () => { const s = await h.startLogin('//evil.com'), l = await h.callback(s.state, s.cookie); expect(l.startsWith('https://app.test/auth/complete#')).toBe(true); const p = new URLSearchParams(new URL(l).hash.slice(1)); expect(p.get('returnTo')).toBe('/app'); return { handoff: p.get('handoff'), verifier: s.verifier }; };
    let x = await go(); expect((await h.call(null, 'POST', '/auth/exchange', x)).status).toBe(200); expect((await h.call(null, 'POST', '/auth/exchange', x)).status).toBe(401);
    x = await go(); expect((await h.call(null, 'POST', '/auth/exchange', { ...x, verifier: 'z'.repeat(64) })).status).toBe(401); expect((await h.call(null, 'POST', '/auth/exchange', x)).status).toBe(401);
    x = await go(); h.w.time! += 61_000; expect((await h.call(null, 'POST', '/auth/exchange', x)).status).toBe(401);
  });
  it('stores only a token hash, expires after 8 hours and revokes', async () => {
    const h = await harness(); let t = await h.login(); expect(JSON.stringify(await db.prepare('SELECT * FROM sessions').all())).not.toContain(t);
    h.w.time! += 8 * HOUR; expect((await h.call(t, 'GET', '/me')).status).toBe(401);
    t = await h.login(); await h.call(t, 'POST', '/logout'); expect((await h.call(t, 'GET', '/me')).status).toBe(401);
  });
});

describe('A04 target verification', () => {
  it('never requests a target before proof', async () => {
    const h = await harness(), t = await h.login(), host = 'proof-test.onrender.com'; h.w.requests.length = 0;
    const c = await h.call(t, 'POST', '/monitors', { name: 'x', environment: 'production', url: `https://${host}/health` }), id = c.data.monitor.id; expect(c.data.monitor.status).toBe('unknown'); expect(h.w.requests).toEqual([]);
    expect((await h.call(t, 'POST', `/monitors/${id}/recheck`)).status).toBe(422); h.w.target(host).proof = 'wrong'; expect((await h.call(t, 'POST', `/monitors/${id}/verify`)).error!.code).toBe('verification_failed');
    await h.until(T0 + 10 * MINUTE); expect(h.w.requests.every((r) => r.url.endsWith('/.well-known/opspilot-verification.txt'))).toBe(true);
    h.w.target(host).proof = c.data.challenge.token + '\n'; expect((await h.call(t, 'POST', `/monitors/${id}/verify`)).data).toMatchObject({ status: 'healthy', verification: 'verified' });
    expect(h.w.requests.at(-1)).toEqual({ url: `https://${host}/health`, method: 'GET' });
  });
  it('rejects unsupported targets, redirects, old challenges and excess attempts', async () => {
    const h = await harness(), t = await h.login();
    for (const url of ['https://example.com/', 'http://a.vercel.app/', 'https://169.254.169.254/']) expect((await h.call(t, 'POST', '/monitors', { name: 'x', environment: 'production', url })).error!.code).toBe('unsupported_target');
    const m = await h.monitor(t); m.target.status = 302; expect((await probe(h.w.deps(), { url: `https://${m.host}/`, expected: 0, marker: null })).fingerprint).toBe('redirect');
    const c = await h.call(t, 'POST', '/monitors', { name: 'x', environment: 'production', url: 'https://late.vercel.app/' }); h.w.target('late.vercel.app').proof = c.data.challenge.token; h.w.time! += DAY + 1; const t2 = await h.login(); expect((await h.call(t2, 'POST', `/monitors/${c.data.monitor.id}/verify`)).error!.message).toMatch(/expired/);
    const n = await h.call(t2, 'POST', `/monitors/${c.data.monitor.id}/challenge`); expect(n.status).toBe(201); const codes = []; for (let i = 0; i < 6; i++) codes.push((await h.call(t2, 'POST', `/monitors/${c.data.monitor.id}/verify`)).status); expect(codes).toEqual([422, 422, 422, 422, 422, 429]);
  });
  it('host change removes proof, expiry stops probes, weekly renewal extends it', async () => {
    const h = await harness(), t = await h.login(), m = await h.monitor(t), v = (await h.call(t, 'GET', `/monitors/${m.id}`)).data.version;
    h.w.time = T0 + 6 * DAY + 2 * HOUR; await h.tick(Date.UTC(2026, 0, 21, 12, 17)); expect((await db.prepare('SELECT verified_until AS v FROM monitors WHERE id=?').bind(m.id).first<{ v: number }>())!.v).toBeGreaterThan(T0 + 12 * DAY);
    const t2 = await h.login(); expect((await h.call(t2, 'PATCH', `/monitors/${m.id}`, { version: v, url: 'https://moved.vercel.app/' })).data.verification).toBe('pending');
    h.w.requests.length = 0; await h.until(h.w.now() + 6 * MINUTE); expect(h.w.requests).toEqual([]);
  });
  it('reserves balanced buckets and refuses a full beta', async () => {
    const h = await harness({ MONITOR_CAP: '2' }), t = await h.login(), a = await h.monitor(t), b = await h.monitor(t); expect([a.bucket, b.bucket]).toEqual([0, 1]); await expect(h.monitor(t)).rejects.toThrow(/full/);
    expect((await h.call(t, 'POST', '/monitors', { name: 'x', environment: 'production', url: 'https://four.vercel.app/' })).error!.code).toBe('quota_exceeded');
  });
});

describe('monitoring', () => {
  it('A05 records three slots with no client', async () => { const h = await harness(), t = await h.login(), m = await h.monitor(t); await h.until(h.w.now() + 15 * MINUTE); expect(await count("SELECT COUNT(*) AS n FROM checks WHERE monitor_id=? AND kind='scheduled'", m.id)).toBe(3); });
  it('A06 one opening, one recovery, one incident', async () => {
    const h = await harness(), t = await h.login(), m = await h.monitor(t); await h.call(t, 'POST', '/channels', { provider: 'discord', webhookUrl: DISCORD }); await h.play(m, [200, 500, 500, 500, 200, 200]);
    const i = (await h.call(t, 'GET', '/incidents')).data; expect(i).toHaveLength(1); expect(i[0]).toMatchObject({ lifecycle: 'resolved', fingerprint: 'http_500', durationMinutes: 15 }); expect(h.w.messages.map((x) => x.text.split(':')[0])).toEqual(['Incident opened', 'Recovery confirmed']);
    expect((await h.call(t, 'GET', `/monitors/${m.id}`)).data.status).toBe('healthy');
  });
  it('A07 duplicate cron, stale leases and gaps cannot corrupt history', async () => {
    const h = await harness(), t = await h.login(), m = await h.monitor(t); const end = await h.play(m, [500]); const last = end - 5 * MINUTE; await h.tick(last); await h.tick(last); expect(await count("SELECT COUNT(*) AS n FROM checks WHERE monitor_id=? AND kind='scheduled'", m.id)).toBe(1);
    h.w.time = end + 500; const c = ctx(h), p = await probe(h.w.deps(), { url: `https://${m.host}/`, expected: 0, marker: null }), lease = (await claim(c, m.id, end))!; expect(await claim(c, m.id, end)).toBeNull();
    expect(await recordScheduled(c, m.id, end, 'other', p, [{ from: 0, minutes: 5 }])).toBe('duplicate'); expect(await count("SELECT COUNT(*) AS n FROM checks WHERE monitor_id=? AND kind='scheduled'", m.id)).toBe(1);
    const both = await Promise.all([recordScheduled(c, m.id, end, lease, p, [{ from: 0, minutes: 5 }]), recordScheduled(c, m.id, end, lease, p, [{ from: 0, minutes: 5 }])]); expect(both.filter((x) => x === 'recorded')).toHaveLength(1); expect(await count('SELECT COUNT(*) AS n FROM incidents')).toBe(1);
    expect(await recordScheduled(c, m.id, last, lease, p, [{ from: 0, minutes: 5 }])).toBe('stale');
  });
  it('A07 a missing slot breaks the streak and lowers coverage', async () => {
    const h = await harness(), t = await h.login(), m = await h.monitor(t); await h.play(m, [500, null, 500, 200]); expect((await h.call(t, 'GET', '/incidents')).data).toEqual([]); h.w.time! += MINUTE;
    const s = (await h.call(t, 'GET', `/monitors/${m.id}/series?range=1h`)).data; expect(s.availability).toMatchObject({ ok: 1, known: 3, expected: 4, coverage: 0.75 }); expect(s.points.map((x: any) => x.result)).toEqual(['fail', 'missing', 'fail', 'ok']);
    expect((await h.call(t, 'GET', `/monitors/${m.id}/checks`)).data.map((x: any) => x.result)).toContain('missing'); h.w.time! += 8 * MINUTE; expect((await h.call(t, 'GET', `/monitors/${m.id}`)).data.status).toBe('unknown');
  });
  it('A08 degradation needs three slow checks', async () => {
    const h = await harness(), t = await h.login(), m = await h.monitor(t); await h.play(m, [...Array(31).fill({ ms: 250 }), { ms: 1850 }, { ms: 250 }]); expect((await h.call(t, 'GET', '/incidents')).data).toEqual([]);
    await h.play(m, [{ ms: 1850 }, { ms: 1850 }, { ms: 1850 }]); expect((await h.call(t, 'GET', '/incidents')).data).toMatchObject([{ severity: 'warning', fingerprint: 'latency' }]); expect((await h.call(t, 'GET', '/overview')).data.counts.degraded).toBe(1);
  }, 60_000);
  it('classifies marker, timeout, throttle and transport results', async () => {
    const h = await harness(), d = h.w.deps(), T = h.w.target('k.vercel.app'), u = 'https://k.vercel.app/', p = (x = {}) => probe(d, { url: u, expected: 0, marker: null, ...x });
    T.body = 'x'.repeat(16 * 1024) + 'READY'; expect((await p({ marker: 'READY' })).fingerprint).toBe('marker_missing'); T.body = 'READY'; expect((await p({ marker: 'READY' })).result).toBe('ok'); expect((await p({ expected: 204 })).fingerprint).toBe('http_200');
    T.status = 429; T.headers = { 'retry-after': '999999' }; expect(await p()).toMatchObject({ result: 'throttled', retryAfterMs: HOUR }); T.error = 'network'; expect((await p()).result).toBe('unknown'); T.error = 'timeout'; vi.useFakeTimers(); const r = p(); await vi.advanceTimersByTimeAsync(8001); expect(await r).toMatchObject({ result: 'fail', fingerprint: 'timeout' }); vi.useRealTimers();
  });
  it('manual checks never change uptime or streaks', async () => { const h = await harness(), t = await h.login(), m = await h.monitor(t); await h.play(m, [500]); m.target.status = 200; expect((await h.call(t, 'POST', `/monitors/${m.id}/recheck`)).status).toBe(202); expect((await h.call(t, 'POST', `/monitors/${m.id}/recheck`)).status).toBe(429); await h.play(m, [500]); expect((await h.call(t, 'GET', '/incidents')).data).toHaveLength(1); });
  it('maintenance suppresses alerts, leaves the denominator and sends one summary', async () => {
    const h = await harness(), t = await h.login(), m = await h.monitor(t); await h.call(t, 'POST', '/channels', { provider: 'discord', webhookUrl: DISCORD }); const e = await h.play(m, [200, 500, 500]);
    await h.call(t, 'POST', '/maintenance', { monitorId: m.id, startsAt: new Date(e - MINUTE).toISOString(), endsAt: new Date(e + 9 * MINUTE).toISOString(), message: 'Planned' }); const e2 = await h.play(m, [500, 500]); expect((await h.call(t, 'GET', `/monitors/${m.id}`)).data.status).toBe('maintenance'); expect(h.w.messages).toHaveLength(1);
    void e2; await h.play(m, [500, 500, 500]); expect(h.w.messages.map((x) => x.text.split(':')[0])).toEqual(['Incident opened', 'Still affected after maintenance']); h.w.time! += MINUTE; expect((await h.call(t, 'GET', `/monitors/${m.id}/series?range=1h`)).data.availability).toMatchObject({ ok: 1, known: 6, expected: 6 });
  });
  it('pause excludes slots and resume rebaselines', async () => { const h = await harness(), t = await h.login(), m = await h.monitor(t); await h.play(m, [500]); await h.call(t, 'POST', `/monitors/${m.id}/pause`); await h.play(m, [500, 500]); await h.call(t, 'POST', `/monitors/${m.id}/resume`); await h.play(m, [500]); expect((await h.call(t, 'GET', '/incidents')).data).toEqual([]); h.w.time! += MINUTE; expect((await h.call(t, 'GET', `/monitors/${m.id}/series?range=1h`)).data.availability).toMatchObject({ known: 2, expected: 2 }); });
  it('acknowledge does not change health', async () => { const h = await harness(), t = await h.login(), m = await h.monitor(t); await h.play(m, [500, 500]); const i = (await h.call(t, 'GET', '/incidents')).data[0]; expect((await h.call(t, 'POST', `/incidents/${i.id}/acknowledge`, { version: 99 })).status).toBe(409); expect((await h.call(t, 'POST', `/incidents/${i.id}/acknowledge`, { version: i.version })).data.lifecycle).toBe('acknowledged'); expect((await h.call(t, 'GET', `/monitors/${m.id}`)).data.status).toBe('down'); });
  it('rollup and retention are repeatable', async () => {
    const h = await harness(), t = await h.login(), m = await h.monitor(t); await h.play(m, [200, 500, 200]); h.w.time = T0 + DAY; const c = ctx(h), p = [{ from: 0, minutes: 5 }]; await rollup(c, p); const a = await db.prepare('SELECT * FROM daily_rollups').all(); await db.prepare('DELETE FROM daily_rollups').run(); await rollup(c, p); expect((await db.prepare('SELECT * FROM daily_rollups').all()).results).toEqual(a.results); expect(a.results[0]).toMatchObject({ ok: 2, known: 3 });
    const old = { ...c, now: T0 + 9 * DAY }; await retention(old); await retention(old); expect(await count('SELECT COUNT(*) AS n FROM checks WHERE monitor_id=?', m.id)).toBe(0); expect(await count('SELECT COUNT(*) AS n FROM daily_rollups')).toBe(1);
  });
});

describe('A09 owner isolation', () => {
  it('hides every resource from another owner', async () => {
    const h = await harness(), a = await h.login(1), b = await h.login(2), m = await h.monitor(a), n = await h.monitor(b); await h.play(m, [500, 500]); m.target.status = 200; await h.play(n, [500, 500]);
    const inc = (await h.call(a, 'GET', '/incidents')).data[0].id, own = (await h.call(b, 'GET', '/incidents')).data.find((x: any) => x.monitorId === n.id).id, doc = (await h.call(a, 'POST', '/documents', { title: 'Secret fix HTTP 500', body: 'Consecutive checks returned HTTP 500 unicorn' })).data.id, bd = (await h.call(a, 'POST', '/boards', { name: 'mine' })).data.id;
    for (const [me, p, body] of [['GET', `/monitors/${m.id}`], ['GET', `/monitors/${m.id}/series`], ['GET', `/monitors/${m.id}/checks`], ['PATCH', `/monitors/${m.id}`, { version: 1 }], ['DELETE', `/monitors/${m.id}`], ['POST', `/monitors/${m.id}/pause`], ['POST', `/monitors/${m.id}/verify`], ['GET', `/incidents/${inc}`], ['GET', `/incidents/${inc}/report`], ['POST', `/incidents/${inc}/notes`, { version: 1, kind: 'note', text: 'x' }], ['POST', `/incidents/${inc}/ask`, { question: 'x' }], ['POST', `/incidents/${inc}/diagnose`], ['GET', `/documents/${doc}`], ['DELETE', `/documents/${doc}`], ['PATCH', `/boards/${bd}`, { version: 1, name: 'x' }], ['DELETE', `/boards/${bd}`]] as [string, string, unknown?][]) { const r = await h.call(b, me, p, body), miss = await h.call(b, me, p.replace(/\/[A-Za-z0-9_-]{22}/, '/AAAAAAAAAAAAAAAAAAAAAA'), body); { expect([me, p, r.status]).toEqual([me, p, 404]); expect(r.error).toEqual(miss.error); } }
    const mine = (await h.call(b, 'POST', '/boards', { name: 'b' })).data; for (const pin of [{ resourceType: 'monitor', resourceId: m.id }, { resourceType: 'document', resourceId: doc }, { resourceType: 'incident', resourceId: inc }]) expect((await h.call(b, 'PUT', `/boards/${mine.id}/pins`, { version: 1, pins: [pin] })).status).toBe(404);
    expect((await h.call(b, 'PUT', `/monitors/${n.id}/dependencies`, { targetIds: [m.id] })).status).toBe(404); expect((await h.call(b, 'PUT', '/status-page', { slug: 'mine-ok', title: 'x', services: [{ monitorId: m.id, alias: 'x' }] })).status).toBe(404);
    expect(JSON.stringify((await h.call(b, 'POST', `/incidents/${own}/ask`, { question: 'similar fixes unicorn' })).data)).not.toContain('Secret'); expect((await h.call(b, 'GET', '/documents?query=unicorn')).data).toEqual([]); expect(JSON.stringify((await h.call(b, 'GET', '/me/export')).data)).not.toContain(m.id);
  });
  it('the schema refuses cross-owner links', async () => { const h = await harness(), a = await h.login(1), b = await h.login(2), m = await h.monitor(a), n = await h.monitor(b); const o = (await db.prepare('SELECT owner_id AS o FROM monitors WHERE id=?').bind(m.id).first<{ o: string }>())!.o; await expect(db.prepare("INSERT INTO dependencies VALUES ('x',?,?,?,0)").bind(o, m.id, n.id).run()).rejects.toThrow(/FOREIGN KEY/); });
});

describe('A10 diagnosis', () => {
  const AI = (run: () => Promise<unknown>) => ({ AI: { run }, AI_ENABLED: 'true', AI_MODEL: 'm', AI_NEURONS_PER_M_INPUT: '20000', AI_NEURONS_PER_M_OUTPUT: '200000' });
  const open = async (o = {}) => { const h = await harness(o), t = await h.login(), m = await h.monitor(t); await h.play(m, [500, 500]); return { h, t, m, id: (await h.call(t, 'GET', '/incidents')).data[0].id as string }; };
  it('needs opt-in, falls back on bad output and enforces quota', async () => {
    let calls = 0, reply: unknown = { response: '{"summary":"x"}' }, prompt = ''; const { h, t, id } = await open(AI(async (..._a: unknown[]) => { calls++; prompt = JSON.stringify(_a); return reply; }) as never), dg = async () => (await h.call(t, 'POST', `/incidents/${id}/diagnose`)).data;
    expect((await dg()).engine).toBe('rules'); expect(calls).toBe(0); expect((await h.call(t, 'PATCH', '/me', { aiOptIn: true })).status).toBe(400); await h.call(t, 'PATCH', '/me', { aiOptIn: true, consentVersion: AI_CONSENT });
    expect(await dg()).toMatchObject({ engine: 'rules', fallbackReason: expect.stringContaining('did not pass') });
    const ev = (await h.call(t, 'GET', `/incidents/${id}`)).data.evidence[0].id; reply = { response: JSON.stringify({ summary: 'Checks failed.', facts: [{ text: 'made up 123', evidenceIds: [ev] }], hypotheses: [], nextChecks: [], verification: [], suggestedAction: null }) }; const ok = await dg(); expect(ok.engine).toBe('ai'); expect(ok.result.facts[0].text).not.toContain('123'); expect(prompt).not.toContain('Bearer');
    reply = { response: JSON.stringify({ summary: 'x', facts: [{ text: 'x', evidenceIds: ['nope'] }], hypotheses: [], nextChecks: [], verification: [], suggestedAction: null }) }; expect((await dg()).engine).toBe('rules'); await db.prepare("UPDATE quotas SET used=40 WHERE scope='ai'").run(); const n = calls; expect(await dg()).toMatchObject({ engine: 'rules', fallbackReason: expect.stringContaining('allowance') }); expect(calls).toBe(n);
  });
  it('answers, saves a verified fix and retrieves it later', async () => {
    const { h, t, m, id } = await open(); expect((await h.call(t, 'POST', `/incidents/${id}/save-fix`, { title: 'x', body: 'y' })).status).toBe(409);
    const v = (await h.call(t, 'GET', `/incidents/${id}`)).data.incident.version; expect((await h.call(t, 'POST', `/incidents/${id}/notes`, { version: v, kind: 'excerpt', text: 'Missing required environment variable QUEUE_URL token=abcdef123456' })).status).toBe(201); const d = (await h.call(t, 'GET', `/incidents/${id}`)).data; expect(JSON.stringify(d)).not.toContain('abcdef123456'); expect(d.evidence.some((e: any) => e.kind === 'excerpt' && e.snapshotVersion === 2)).toBe(true);
    await h.play(m, [200, 200]); expect((await h.call(t, 'POST', `/incidents/${id}/save-fix`, { title: 'Restore QUEUE_URL', body: '# Fix\nSet QUEUE_URL and restart <script>x</script>' })).data).toMatchObject({ verified: true, body: '# Fix\nSet QUEUE_URL and restart' });
    await h.play(m, [500, 500]); const next = (await h.call(t, 'GET', '/incidents')).data[0].id, a = (await h.call(t, 'POST', `/incidents/${next}/ask`, { question: 'Any similar fixes?' })).data; expect(a).toMatchObject({ engine: 'rules', sources: [{ title: 'Restore QUEUE_URL' }] }); expect(a.sources[0].components.fingerprint).toBe(0.5);
    const r = (await h.call(t, 'GET', `/incidents/${id}/report`)).data; expect(r).toMatchObject({ durationMinutes: 10, lifecycle: 'resolved' }); expect(r.coverage).toEqual({ expected: 4, known: 4 });
  });
});

async function connected(over = {}) {
  const h = await harness(over), t = await h.login(), m = await h.monitor(t), ids: Record<string, string> = {};
  for (const [access, inst] of [['read', 77], ['retry', 78]] as const) { const s = await h.call(t, 'POST', '/integrations/github/start', { access }), r = await h.send(new Request(`https://api.test/v1/integrations/github/callback?installation_id=${inst}&code=local-code&state=${new URL(s.data.url).searchParams.get('state')}`, { redirect: 'manual' })); expect(r.headers.get('location')).toContain('result=connected'); }
  for (const i of (await h.call(t, 'GET', '/integrations')).data) { ids[i.provider] = i.id; expect((await h.call(t, 'PUT', `/integrations/${i.id}/repositories`, { repositories: [{ repoId: '501', monitorId: m.id }] })).data.repositories[0].monitorId).toBe(m.id); }
  const g = h.w.github, base = { installation: { id: 77 }, repository: { id: 501, full_name: g.repo.full_name, default_branch: 'main' } };
  const hook = async (event: string, payload: object, delivery?: string, secret?: string) => (await h.send(await signedHook('https://api.test', event, { ...base, ...payload }, delivery, secret))).status;
  const runHook = (o = {}, inst = 77) => hook('workflow_run', { installation: { id: inst }, action: 'completed', workflow_run: { ...g.run, html_url: 'https://github.com/x', updated_at: new Date(h.w.now()).toISOString(), ...o } });
  return { h, t, m, ids, hook, runHook, g };
}
describe('A11 GitHub webhooks', () => {
  it('rejects bad signatures, deduplicates and never treats a push as a deployment', async () => {
    const { h, t, hook, m } = await connected(), push = { ref: 'refs/heads/main', after: 'b'.repeat(40) }; expect(await hook('push', push, 'delivery-1', 'wrong')).toBe(401); expect(await count('SELECT COUNT(*) AS n FROM deployments')).toBe(0);
    expect(await hook('push', push, 'delivery-1')).toBe(202); expect(await hook('push', push, 'delivery-1')).toBe(202); let d = (await h.call(t, 'GET', '/deployments')).data; expect(d).toHaveLength(1); expect(d[0]).toMatchObject({ state: 'pushed', evidence: 'not_deployed' });
    await h.play(m, [200, 200, 200]); await hook('deployment_status', { deployment: { id: 8, environment: 'production', sha: 'b'.repeat(40), ref: 'main' }, deployment_status: { state: 'success', created_at: new Date(h.w.now()).toISOString() } }, 'delivery-2'); await h.play(m, [500, 500, 500]); d = (await h.call(t, 'GET', '/deployments')).data[0]; expect(d).toMatchObject({ state: 'success', evidence: 'sufficient' }); expect([d.before.length, d.after.length]).toEqual([3, 3]);
    const i = (await h.call(t, 'GET', '/incidents')).data[0]; expect((await h.call(t, 'GET', `/incidents/${i.id}`)).data.evidence.some((e: any) => e.kind === 'deployment')).toBe(true); expect((await h.call(t, 'POST', `/incidents/${i.id}/ask`, { question: 'What changed?' })).data.text).toContain('Timing alone');
  });
  it('refuses an installation the person cannot see and stops on removal', async () => {
    const h = await harness(), t = await h.login(), s = await h.call(t, 'POST', '/integrations/github/start', {}); h.w.github.installationUser = 5; expect((await h.send(new Request(`https://api.test/v1/integrations/github/callback?installation_id=77&code=local-code&state=${new URL(s.data.url).searchParams.get('state')}`, { redirect: 'manual' }))).headers.get('location')).toContain('not_allowed');
    const c = await connected(); await c.hook('installation', { action: 'deleted' }); expect((await c.h.call(c.t, 'GET', '/integrations')).data.map((x: any) => x.provider)).toEqual(['github_retry']); await c.hook('push', { ref: 'refs/heads/main', after: 'c'.repeat(40) }); expect(await count('SELECT COUNT(*) AS n FROM deployments')).toBe(0);
  });
});
describe('A12 and A13 approved retry', () => {
  const failing = async () => { const c = await connected(); await c.h.play(c.m, [500, 500]); await c.runHook(); c.t = await c.h.login(); const id = (await c.h.call(c.t, 'GET', '/incidents')).data[0].id as string; return Object.assign(c, { id, propose: () => c.h.call(c.t, 'POST', `/incidents/${id}/proposals`, { runId: '9001' }) }); };
  const ok = (p: any) => ({ approvalToken: p.data.approvalToken, version: p.data.action.version });
  it('needs a recent sign-in, an unexpired token and an unchanged run', async () => {
    const c = await failing(); let p = await c.propose(); expect(p.data.action.state).toBe('proposed'); expect(JSON.stringify((await db.prepare('SELECT * FROM actions').all()).results)).not.toContain(p.data.approvalToken); const u = `/actions/${p.data.action.id}/approve`;
    expect((await c.h.call(c.t, 'POST', u, { ...ok(p), approvalToken: 'x'.repeat(43) })).status).toBe(409); c.h.w.time! += 5 * MINUTE + 1; expect((await c.h.call(c.t, 'POST', u, ok(p))).error!.message).toMatch(/expired/); expect((await c.h.call(c.t, 'GET', `/actions/${p.data.action.id}`)).data.state).toBe('expired'); c.h.w.time! += 6 * MINUTE; expect((await c.propose()).error!.code).toBe('reauth_required');
    c.t = await c.h.login(); p = await c.propose(); c.g.headSha = 'd'.repeat(40); expect((await c.h.call(c.t, 'POST', `/actions/${p.data.action.id}/approve`, ok(p))).error!.message).toMatch(/Nothing was sent/); expect(c.g.rerunCalls).toBe(0); expect((await c.propose()).error!.message).toMatch(/moved/);
    c.g.headSha = 'a'.repeat(40); for (const x of [{ head_repository: { full_name: 'fork/x' } }, { event: 'pull_request' }]) { const old = { ...c.g.run }; Object.assign(c.g.run, x); expect((await c.propose()).status).toBe(403); c.g.run = old; } expect(c.g.rerunCalls).toBe(0);
  });
  it('runs once on a double click, and job success leaves the incident open', async () => {
    const c = await failing(), p = await c.propose(), u = `/actions/${p.data.action.id}/approve`, r = await Promise.all([c.h.call(c.t, 'POST', u, ok(p)), c.h.call(c.t, 'POST', u, ok(p))]); expect(r.map((x) => x.status).sort()).toEqual([202, 409]); expect(c.g.rerunCalls).toBe(1); expect(r.find((x) => x.status === 202)!.data.history.map((x: any) => x.state)).toEqual(['proposed', 'approved', 'executing', 'accepted']);
    expect((await c.propose()).error!.message).toMatch(/Review/); await c.runHook({ run_attempt: 2, conclusion: 'success' }); expect((await c.h.call(c.t, 'GET', `/actions/${p.data.action.id}`)).data.state).toBe('succeeded'); await c.h.play(c.m, [500]); const d = (await c.h.call(c.t, 'GET', `/incidents/${c.id}`)).data; expect(d.incident.lifecycle).toBe('open'); expect(d.reviewRequired).toBe(true);
    expect((await c.h.call(c.t, 'POST', `/incidents/${c.id}/notes`, { version: d.incident.version, kind: 'review', text: 'Checked output' })).status).toBe(201); expect((await c.h.call(c.t, 'GET', `/incidents/${c.id}`)).data.reviewRequired).toBe(false);
  });
  it('marks a timeout unknown, polls it and never sends again', async () => {
    const c = await failing(), p = await c.propose(); c.g.rerun = 'timeout'; expect((await c.h.call(c.t, 'POST', `/actions/${p.data.action.id}/approve`, ok(p))).data.state).toBe('unknown'); await c.h.until(c.h.w.now() + 5 * MINUTE); expect(c.g.rerunCalls).toBe(1); Object.assign(c.g.run, { run_attempt: 2, conclusion: 'failure' }); await c.h.until(c.h.w.now() + 20 * MINUTE); expect((await c.h.call(c.t, 'GET', `/actions/${p.data.action.id}`)).data.state).toBe('failed'); expect(c.g.rerunCalls).toBe(1);
  });
  it('declines and requires the retry app', async () => { const c = await failing(), p = await c.propose(); expect((await c.h.call(c.t, 'POST', `/actions/${p.data.action.id}/decline`, { version: p.data.action.version })).data.state).toBe('declined'); await c.h.call(c.t, 'DELETE', `/integrations/${c.ids.github_retry}`); expect((await c.propose()).status).toBe(403); });
});

describe('A14 alerts', () => {
  it('retries within bounds while monitoring continues', async () => {
    const h = await harness(), t = await h.login(), m = await h.monitor(t), ch = (await h.call(t, 'POST', '/channels', { provider: 'discord', webhookUrl: DISCORD })).data.channel; expect(JSON.stringify((await db.prepare('SELECT * FROM channels').all()).results)).not.toContain('xxxx');
    h.w.channelDown = true; await h.play(m, [500, 500]); await h.until(h.w.now() + 40 * MINUTE); const d = (await h.call(t, 'GET', `/channels/${ch.id}/deliveries`)).data; expect(d).toMatchObject([{ state: 'failed', attempts: 4 }]); expect(JSON.stringify(d)).not.toContain('discord.com'); expect(await count("SELECT COUNT(*) AS n FROM checks WHERE monitor_id=? AND kind='scheduled'", m.id)).toBeGreaterThanOrEqual(9);
  });
  it('honours backoff and revocation', async () => {
    const h = await harness(), t = await h.login(), m = await h.monitor(t), ch = (await h.call(t, 'POST', '/channels', { provider: 'discord', webhookUrl: DISCORD })).data.channel; h.w.channelStatus = 429; h.w.channelHeaders = { 'retry-after': '600' }; await h.play(m, [500, 500]); const o = (await db.prepare('SELECT next_at AS n, updated_at AS u FROM outbox').first<{ n: number; u: number }>())!; expect(o.n - o.u).toBe(600_000);
    await h.call(t, 'DELETE', `/channels/${ch.id}`); h.w.channelStatus = 200; await h.until(h.w.now() + 20 * MINUTE); expect(h.w.messages).toEqual([]); expect(await count("SELECT COUNT(*) AS n FROM outbox WHERE state='cancelled'")).toBe(1);
  });
  it('rejects look-alike Discord addresses', async () => { const h = await harness(), t = await h.login(); for (const u of [DISCORD.replace('discord.com', 'discord.com.evil.io'), DISCORD.replace('https', 'http'), DISCORD + '?x=1', DISCORD.replace('discord.com', 'user@discord.com')]) expect((await h.call(t, 'POST', '/channels', { provider: 'discord', webhookUrl: u })).status).toBe(422); });
  it('pairs Telegram with a code and chat confirmation', async () => {
    const h = await harness(), t = await h.login(), c = (await h.call(t, 'POST', '/channels', { provider: 'telegram' })).data; let n = 1; const say = async (text: string, chat = 42, secret = 'fixture-telegram') => (await h.send(new Request('https://api.test/v1/hooks/telegram', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': secret }, body: JSON.stringify({ update_id: n++, message: { text, chat: { id: chat } } }) }))).status, st = async () => (await h.call(t, 'GET', '/channels')).data[0].state;
    expect(await say(c.pairing.command, 42, 'bad')).toBe(401); await say(c.pairing.command); expect(await st()).toBe('awaiting_confirmation'); await say('/confirm', 43); expect(await st()).toBe('awaiting_confirmation'); await say('/confirm'); expect(await st()).toBe('active'); await say('/stop'); expect(await st()).toBe('disabled');
  });
});

it('A15 publishes only the safe projection and unpublishes at once', async () => {
  const h = await harness(), t = await h.login(), m = await h.monitor(t); await h.play(m, [200, 500, 500]); expect((await h.call(t, 'PUT', '/status-page', { slug: 'admin', title: 'x', services: [] })).status).toBe(400); await h.call(t, 'PUT', '/status-page', { slug: 'acme-status', title: 'Acme', services: [{ monitorId: m.id, alias: 'Checkout' }] }); expect((await h.call(null, 'GET', '/public/status/acme-status')).status).toBe(404);
  await h.call(t, 'POST', '/status-page/publish'); expect((await h.call(t, 'POST', '/status-page/updates', { text: 'Looking', state: 'investigating', confirmPublic: false })).status).toBe(400); await h.call(t, 'POST', '/status-page/updates', { text: 'Looking', state: 'investigating', confirmPublic: true });
  const p = await h.call(null, 'GET', '/public/status/acme-status'), s = JSON.stringify(p.data); expect(p.data.services[0]).toMatchObject({ name: 'Checkout', status: 'down' }); for (const x of [m.id, m.host, 'user-1001', 'HTTP 500', 'onrender']) expect(s).not.toContain(x); expect(p.headers.get('cache-control')).toBe('no-store'); await h.call(t, 'POST', '/status-page/unpublish'); expect((await h.call(null, 'GET', '/public/status/acme-status')).status).toBe(404);
});
it('A16 boards keep order, reject stale edits and hide expired records', async () => {
  const h = await harness(), t = await h.login(), m = await h.monitor(t), d = (await h.call(t, 'POST', '/documents', { title: 'Doc', body: 'x' })).data, b = (await h.call(t, 'POST', '/boards', { name: 'b' })).data, P = [{ resourceType: 'document', resourceId: d.id }, { resourceType: 'monitor', resourceId: m.id }]; const s = await h.call(t, 'PUT', `/boards/${b.id}/pins`, { version: 1, pins: P }); expect(s.data.pins).toEqual(P); expect((await h.call(t, 'PUT', `/boards/${b.id}/pins`, { version: 1, pins: [] })).status).toBe(409);
  await h.call(t, 'DELETE', `/monitors/${m.id}`); expect((await h.call(t, 'GET', '/boards')).data[0].pins).toEqual([P[0]]); await h.call(t, 'DELETE', `/boards/${b.id}`); expect((await h.call(t, 'GET', `/documents/${d.id}`)).status).toBe(200);
});
it('A17 deletion ends access at once, purges repeatably and keeps other owners', async () => {
  const h = await harness(), a = await h.login(1), b = await h.login(2), m = await h.monitor(a), n = await h.monitor(b); await h.play(m, [500, 500]); await h.call(a, 'PUT', '/status-page', { slug: 'gone-page', title: 'x', services: [{ monitorId: m.id, alias: 'x' }] }); await h.call(a, 'POST', '/status-page/publish'); h.w.time! += 11 * MINUTE; expect((await h.call(a, 'DELETE', '/me')).error!.code).toBe('reauth_required');
  const a2 = await h.login(1); expect((await h.call(a2, 'DELETE', '/me')).status).toBe(204); for (const x of [a, a2]) expect((await h.call(x, 'GET', '/me')).status).toBe(401); expect((await h.call(null, 'GET', '/public/status/gone-page')).status).toBe(404); await purgeAccounts(ctx(h)); await purgeAccounts(ctx(h)); expect(await count('SELECT COUNT(*) AS n FROM users')).toBe(1); expect(await count('SELECT COUNT(*) AS n FROM checks WHERE monitor_id=?', m.id)).toBe(0); expect((await h.call(b, 'GET', `/monitors/${n.id}`)).status).toBe(200); expect((await h.call(await h.login(1), 'GET', '/monitors')).data).toEqual([]);
});
describe('A18 free allowance', () => {
  const use = (r: number, t: number) => db.prepare("INSERT INTO quotas VALUES ('usage','writes',?,?,?)").bind(Math.floor(t / DAY) * DAY, Math.round(r * 100_000), t + 2 * DAY).run();
  it('freezes optional work, slows cadence and leaves missing checks unknown', async () => {
    const h = await harness(), t = await h.login(), m = await h.monitor(t); await db.prepare("DELETE FROM quotas WHERE scope='usage'").run(); await use(0.85, h.w.now()); expect((await h.call(t, 'POST', '/monitors', { name: 'x', environment: 'production', url: 'https://z.vercel.app/' })).status).toBe(429); expect((await h.call(t, 'POST', `/monitors/${m.id}/recheck`)).status).toBe(429); await h.play(m, [200]); expect((await h.call(t, 'GET', `/monitors/${m.id}`)).data.status).toBe('healthy');
    await db.prepare("UPDATE quotas SET used=92000 WHERE scope='usage' AND key='writes'").run(); await h.until(h.w.now() + 21 * MINUTE); expect((await h.call(t, 'GET', '/usage')).data).toMatchObject({ level: 'reserve', cadenceMinutes: 10 }); await db.prepare("UPDATE quotas SET used=100000 WHERE scope='usage' AND key='writes'").run(); const n = await count("SELECT COUNT(*) AS n FROM checks WHERE kind='scheduled'"); await h.until(h.w.now() + 15 * MINUTE); expect(await count("SELECT COUNT(*) AS n FROM checks WHERE kind='scheduled'")).toBe(n); expect((await h.call(t, 'GET', `/monitors/${m.id}`)).data.status).toBe('unknown');
  });
  it('measured D1 rows stay under the estimates', async () => {
    const h = await harness(), t = await h.login(), m = await h.monitor(t); await h.play(m, Array(62).fill(200)); let w = 0, r = 0; const wrap = (s: any): any => ({ __s: s, bind: (...a: unknown[]) => wrap(s.bind(...a)), first: async () => { const x = await s.all(); add(x.meta); return x.results[0] ?? null; }, all: async () => { const x = await s.all(); add(x.meta); return x; }, run: async () => { const x = await s.run(); add(x.meta); return x; } }), add = (x: any) => { w += x.rows_written ?? 0; r += x.rows_read ?? 0; };
    const metered = { prepare: (q: string) => wrap(db.prepare(q)), batch: async (s: any[]) => { const x = await db.batch(s.map((y) => y.__s)); x.forEach((y) => add(y.meta)); return x; } } as unknown as D1Database, slot = Math.floor(h.w.now() / MINUTE) * MINUTE + 5 * MINUTE; h.w.time = slot + 500; const c = { ...ctx(h), db: metered }, l = (await claim(c, m.id, slot))!; await recordScheduled(c, m.id, slot, l, await probe(h.w.deps(), { url: `https://${m.host}/`, expected: 0, marker: null }), [{ from: 0, minutes: 5 }]);
    console.log(`MEASURED one healthy check: rows_written=${w} rows_read=${r}`); expect(w).toBeLessThanOrEqual(COST.checkWrites); expect(r).toBeLessThanOrEqual(COST.checkReads);
  }, 60_000);
});
it('operator blocks stop a host', async () => { const h = await harness(), t = await h.login(); await db.prepare("INSERT INTO target_blocks VALUES ('bad.vercel.app','abuse',0)").run(); expect((await h.call(t, 'POST', '/monitors', { name: 'x', environment: 'production', url: 'https://bad.vercel.app/' })).status).toBe(403); });
