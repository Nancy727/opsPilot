/** Talks to the OpsPilot running on this computer. It refuses any other host. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
export const API = 'http://localhost:8787';
export async function login() {
  const verifier = randomBytes(48).toString('base64url'), a = await fetch(`${API}/v1/auth/github/start?challenge=${createHash('sha256').update(verifier).digest('base64url')}`, { redirect: 'manual' }), state = new URL(a.headers.get('location')).searchParams.get('state');
  const b = await fetch(`${API}/v1/auth/github/callback?code=local-code&state=${state}`, { redirect: 'manual', headers: { cookie: a.headers.get('set-cookie').split(';')[0] } }), h = new URLSearchParams(new URL(b.headers.get('location')).hash.slice(1));
  const r = await fetch(`${API}/v1/auth/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handoff: h.get('handoff'), verifier }) }); return (await r.json()).data.token;
}
export const client = (token) => async (m, p, b) => {
  for (;;) { const r = await fetch(`${API}/v1${p}`, { method: m, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': randomUUID() }, ...(b ? { body: JSON.stringify(b) } : {}) }), j = r.status === 204 ? {} : await r.json(); if (r.status === 429 && /last minute/.test(j.error?.message ?? '')) { await new Promise((x) => setTimeout(x, 15_000)); continue; } if (!r.ok) throw new Error(`${m} ${p}: ${j.error?.message ?? r.status}`); return j.data; }
};
export const dev = async (p, b) => { const r = await fetch(`${API}/dev/${p}`, { method: 'POST', body: JSON.stringify(b ?? {}) }); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); };
