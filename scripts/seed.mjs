/** Fills the LOCAL fixture workspace with fictional services. It needs "pnpm dev" running and refuses any other host. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
const API = 'http://localhost:8787', dev = async (p, b) => { const r = await fetch(`${API}/dev/${p}`, { method: 'POST', body: JSON.stringify(b ?? {}) }); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); };
export async function login() {
  const verifier = randomBytes(48).toString('base64url'), a = await fetch(`${API}/v1/auth/github/start?challenge=${createHash('sha256').update(verifier).digest('base64url')}`, { redirect: 'manual' }), state = new URL(a.headers.get('location')).searchParams.get('state');
  const b = await fetch(`${API}/v1/auth/github/callback?code=local-code&state=${state}`, { redirect: 'manual', headers: { cookie: a.headers.get('set-cookie').split(';')[0] } }), h = new URLSearchParams(new URL(b.headers.get('location')).hash.slice(1));
  const r = await fetch(`${API}/v1/auth/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handoff: h.get('handoff'), verifier }) }); return (await r.json()).data.token;
}
const t = await login(), call = async (m, p, b) => { const r = await fetch(`${API}/v1${p}`, { method: m, headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json', 'idempotency-key': randomUUID() }, ...(b ? { body: JSON.stringify(b) } : {}) }), j = r.status === 204 ? {} : await r.json(); if (!r.ok) throw new Error(`${m} ${p}: ${JSON.stringify(j.error)}`); return j.data; };
if ((await call('GET', '/monitors')).length) { console.log('The local workspace already has monitors. Run "pnpm db:reset" first.'); process.exit(0); }
const ids = {};
for (const [name, host, delay] of [['Demo Orders API', 'demo-orders-api.onrender.com', 140], ['Demo Storefront', 'demo-storefront.vercel.app', 420], ['Demo Payments worker', 'demo-payments-worker.onrender.com', 210]]) {
  const c = await call('POST', '/monitors', { name, environment: 'production', url: `https://${host}/health`, expected: '2xx', marker: null }); await dev('target', { host, proof: c.challenge.token, status: 200, delayMs: delay }); await call('POST', `/monitors/${c.monitor.id}/verify`, {}); ids[name] = c.monitor.id;
}
await call('PUT', `/monitors/${ids['Demo Storefront']}/dependencies`, { targetIds: [ids['Demo Orders API']] }); console.log('Recording three hours of fictional checks…'); await dev('advance', { minutes: 180 });
await dev('target', { host: 'demo-storefront.vercel.app', delayMs: 1900 }); await dev('advance', { minutes: 6 }); await dev('target', { host: 'demo-payments-worker.onrender.com', status: 500 }); await dev('advance', { minutes: 12 });
console.log('Done. Sign in at http://localhost:5173/login and choose "Continue as local-developer".');
