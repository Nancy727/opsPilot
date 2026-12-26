/** Contract fixtures for local development and tests. Nothing in src/ may import this directory. */
import type { Deps, Env } from '../src/env';
import { b64u, hmacHex } from '../src/util';
export interface Target { status: number; delayMs: number; body: string; headers: Record<string, string>; error?: 'network' | 'timeout'; proof: string | null }
const json = (v: unknown, status = 200, headers = {}) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', ...headers } });
export const SHA_A = 'a'.repeat(40);
export class World {
  time: number | null = null; offset = 0;
  targets = new Map<string, Target>(); requests: { url: string; method: string }[] = []; messages: { to: string; text: string }[] = [];
  channelStatus = 200; channelHeaders: Record<string, string> = {}; channelDown = false;
  user = { id: 1001, login: 'local-developer' };
  github = { repo: { id: 501, full_name: 'local/diagnostics', private: false, fork: false, default_branch: 'main' }, protected: true, headSha: SHA_A, run: { id: 9001, run_attempt: 1, name: 'Diagnostics', path: '.github/workflows/diagnostics.yml', head_branch: 'main', head_sha: SHA_A, event: 'push', status: 'completed', conclusion: 'failure' as string | null, head_repository: { full_name: 'local/diagnostics' } as { full_name: string } | null }, labels: ['ubuntu-latest'], rerun: 'accept' as 'accept' | 'timeout' | 'refuse', rerunCalls: 0, installationUser: 1001 };
  now = () => (this.time ?? Date.now()) + this.offset;
  target(host: string): Target { let t = this.targets.get(host); if (!t) this.targets.set(host, (t = { status: 200, delayMs: 180, body: 'ok', headers: {}, proof: null })); return t; }
  deps = (origin = 'https://api.test'): Deps => ({ fetch: this.fetch as typeof fetch, now: this.now, githubWeb: `${origin}/dev/github`, githubApi: 'https://api.github.com', telegramApi: 'https://api.telegram.org' });
  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const u = new URL(typeof input === 'string' || input instanceof URL ? input : input.url), method = init.method ?? 'GET'; this.requests.push({ url: u.href, method });
    if (/\.(?:vercel\.app|onrender\.com|netlify\.app)$/.test(u.hostname)) {
      const t = this.target(u.hostname);
      if (u.pathname === '/.well-known/opspilot-verification.txt') return t.proof === null ? new Response('missing', { status: 404 }) : new Response(t.proof);
      if (t.error === 'network') throw new TypeError('connection reset');
      if (t.error === 'timeout') return new Promise((_, no) => init.signal?.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError')), { once: true }));
      if (this.time !== null) this.time += t.delayMs; else this.offset += t.delayMs;
      return new Response([204, 304].includes(t.status) ? null : t.body, { status: t.status, headers: t.headers });
    }
    if (u.hostname === 'discord.com' || u.hostname === 'api.telegram.org') { if (this.channelDown) throw new TypeError('offline'); const b = JSON.parse(String(init.body)) as { content?: string; text?: string }; if (this.channelStatus < 300) this.messages.push({ to: u.hostname, text: b.content ?? b.text ?? '' }); return new Response('{}', { status: this.channelStatus, headers: this.channelHeaders }); }
    if (u.pathname === '/dev/github/login/oauth/access_token') { const b = JSON.parse(String(init.body)) as { code: string }; return b.code === 'local-code' ? json({ access_token: 'fixture-user-token' }) : json({ error: 'bad_verification_code' }); }
    if (u.hostname === 'api.github.com') {
      const g = this.github, p = u.pathname, r = `/repos/${g.repo.full_name}`;
      if (p === '/user') return json(this.user);
      if (p === '/user/installations') return json({ installations: g.installationUser === this.user.id ? [{ id: 77, account: { login: 'local' }, permissions: { metadata: 'read', actions: 'read' } }, { id: 78, account: { login: 'local' }, permissions: { metadata: 'read', actions: 'write' } }] : [] });
      if (/^\/app\/installations\/\d+\/access_tokens$/.test(p)) return json({ token: 'fixture-installation-token' }, 201);
      if (p === '/installation/repositories' || /^\/user\/installations\/\d+\/repositories$/.test(p)) return json({ repositories: [g.repo] });
      if (p === r) return json(g.repo);
      if (p === `${r}/actions/runs/${g.run.id}`) return json({ ...g.run, html_url: `https://github.com/${g.repo.full_name}/actions/runs/${g.run.id}` });
      if (p === `${r}/actions/runs/${g.run.id}/jobs`) return json({ jobs: [{ labels: g.labels }] });
      if (p === `${r}/branches/${g.repo.default_branch}`) return json({ protected: g.protected, commit: { sha: g.headSha } });
      if (p === `${r}/actions/runs/${g.run.id}/rerun-failed-jobs` && method === 'POST') { g.rerunCalls++; if (g.rerun === 'timeout') throw new DOMException('timed out', 'TimeoutError'); return g.rerun === 'refuse' ? json({}, 403) : json({}, 201); }
      return json({ message: 'Not Found' }, 404);
    }
    throw new TypeError(`Fixture transport blocked ${u.origin}`);
  };
}
let pem: Promise<string> | null = null;
const key = () => (pem ??= (async () => { const k = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair; return `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array((await crypto.subtle.exportKey('pkcs8', k.privateKey)) as ArrayBuffer)))}\n-----END PRIVATE KEY-----`; })());
/** Throwaway values for fixtures. They authenticate nothing outside this process. */
export async function fixtureEnv(e: Env): Promise<Env> {
  const k = await key();
  return { ...e, GITHUB_CLIENT_ID: 'fixture', GITHUB_CLIENT_SECRET: 'fixture', GITHUB_WEBHOOK_SECRET: 'fixture-webhook', TELEGRAM_BOT_TOKEN: '1:fixture', TELEGRAM_WEBHOOK_SECRET: 'fixture-telegram', DATA_ENCRYPTION_KEY: b64u(new Uint8Array(32).fill(7)), ACTIONS_ENABLED: 'true', RETRY_ALLOWLIST: JSON.stringify([{ repo: 'local/diagnostics', workflowPath: '.github/workflows/diagnostics.yml', sha: SHA_A }]),
    GITHUB_APP_ID: '1', GITHUB_APP_SLUG: 'fixture-read', GITHUB_APP_CLIENT_ID: 'fixture', GITHUB_APP_CLIENT_SECRET: 'fixture', GITHUB_APP_PRIVATE_KEY: k, GITHUB_RETRY_APP_ID: '2', GITHUB_RETRY_APP_SLUG: 'fixture-retry', GITHUB_RETRY_APP_CLIENT_ID: 'fixture', GITHUB_RETRY_APP_CLIENT_SECRET: 'fixture', GITHUB_RETRY_APP_PRIVATE_KEY: k };
}
export async function signedHook(origin: string, event: string, payload: unknown, delivery: string = crypto.randomUUID(), secret = 'fixture-webhook') {
  const body = JSON.stringify(payload);
  return new Request(`${origin}/v1/hooks/github`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': delivery, 'x-hub-signature-256': `sha256=${await hmacHex(secret, new TextEncoder().encode(body).buffer as ArrayBuffer)}` } });
}
