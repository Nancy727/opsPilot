import { createExecutionContext, env as raw, waitOnExecutionContext } from 'cloudflare:test';
import { MINUTE } from '@opspilot/domain';
import { fixtureEnv, World } from '../dev/fixtures';
import { createWorker } from '../src/app';
import type { Env } from '../src/env';
import { resetMemoryLimits } from '../src/quota';
import { b64u, random } from '../src/util';
export const db = (raw as unknown as Env).DB;
export const T0 = Date.UTC(2026, 0, 15, 10, 0);
export interface Res { status: number; data: any; error?: { code: string; message: string; fieldErrors?: Record<string, string>; retryAfterSeconds?: number }; headers: Headers; meta?: any }
export async function harness(over: Partial<Env> = {}, production = false) {
  for (const t of ['users', 'auth_flows', 'deliveries', 'quotas', 'scheduler_health', 'target_blocks']) await db.prepare(`DELETE FROM ${t}`).run();
  await db.prepare('DELETE FROM cadence WHERE from_at>0').run(); resetMemoryLimits();
  const w = new World(); w.time = T0;
  const env = { ...(await fixtureEnv(raw as unknown as Env)), ...over }, worker = createWorker(w.deps(), { production, checkResponses: true });
  const send = async (req: Request): Promise<Response> => { const x = createExecutionContext(), r = await worker.fetch(req, env, x); await waitOnExecutionContext(x); return r; };
  const call = async (token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res> => {
    // Quota windows are covered in their own tests.
    if (method !== 'GET' && !headers['x-keep-quota']) await db.prepare("DELETE FROM quotas WHERE scope='mutation'").run();
    const r = await send(new Request(`https://api.test/v1${path}`, { method, headers: { origin: 'https://app.test', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(method === 'GET' || method === 'DELETE' ? {} : { 'content-type': 'application/json' }), 'idempotency-key': random(12), ...headers }, ...(method === 'GET' || method === 'DELETE' ? {} : { body: JSON.stringify(body ?? {}) }) }));
    const text = await r.text(), j = text ? JSON.parse(text) : {}; return { status: r.status, data: j.data, error: j.error, meta: j.meta, headers: r.headers };
  };
  async function startLogin(returnTo = '/app') {
    const verifier = random(48), challenge = b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const r = await send(new Request(`https://api.test/v1/auth/github/start?challenge=${challenge}&returnTo=${encodeURIComponent(returnTo)}`, { redirect: 'manual' }));
    return { verifier, state: new URL(r.headers.get('location')!).searchParams.get('state')!, cookie: r.headers.get('set-cookie')!.split(';')[0]!, location: r.headers.get('location')!, setCookie: r.headers.get('set-cookie')! };
  }
  const callback = async (state: string, cookie: string, q = 'code=local-code') => (await send(new Request(`https://api.test/v1/auth/github/callback?${q}&state=${state}`, { redirect: 'manual', headers: { cookie } }))).headers.get('location')!;
  async function login(id = 1001) {
    w.user = { id, login: `user-${id}` }; w.github.installationUser = id; const s = await startLogin(), loc = await callback(s.state, s.cookie), handoff = new URLSearchParams(new URL(loc).hash.slice(1)).get('handoff');
    return (await call(null, 'POST', '/auth/exchange', { handoff, verifier: s.verifier })).data.token as string;
  }
  const tick = (at = w.now()) => worker.scheduled(at, env);
  /** Runs the cron for every minute up to and including the target time. */
  async function until(t: number) { for (let m = Math.floor(w.now() / MINUTE) * MINUTE + MINUTE; m <= t; m += MINUTE) { w.time = m + 500; await tick(m); } }
  async function monitor(token: string, host = `svc-${random(6).toLowerCase().replace(/[^a-z0-9]/g, 'x')}.onrender.com`, extra = {}) {
    const c = await call(token, 'POST', '/monitors', { name: host.split('.')[0], environment: 'production', url: `https://${host}/health`, expected: '2xx', marker: null, ...extra });
    if (c.status !== 201) throw new Error(JSON.stringify(c.error)); w.target(host).proof = c.data.challenge.token;
    const v = await call(token, 'POST', `/monitors/${c.data.monitor.id}/verify`); if (v.status !== 200) throw new Error(JSON.stringify(v.error));
    const row = (await db.prepare('SELECT bucket FROM monitors WHERE id=?').bind(c.data.monitor.id).first<{ bucket: number }>())!;
    return { id: c.data.monitor.id as string, host, bucket: row.bucket, target: w.target(host) };
  }
  /** Plays one status per scheduled slot. null skips the cron for that slot. */
  async function play(m: { bucket: number; target: { status: number; delayMs: number } }, steps: (number | null | { ms: number })[]) {
    let s = Math.floor(w.now() / MINUTE) * MINUTE + MINUTE; while ((s / MINUTE) % 5 !== m.bucket) s += MINUTE;
    for (const x of steps) { w.time = s + 500; if (x !== null) { if (typeof x === 'number') { m.target.status = x; m.target.delayMs = 250; } else { m.target.status = 200; m.target.delayMs = x.ms; } await tick(s); } s += 5 * MINUTE; }
    return s;
  }
  return { w, env, worker, send, call, login, startLogin, callback, tick, until, monitor, play };
}
export const count = async (sql: string, ...a: (string | number)[]) => (await db.prepare(sql).bind(...a).first<{ n: number }>())!.n;
