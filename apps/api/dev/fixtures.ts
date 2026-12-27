/** Contract fixtures for local development and tests. Nothing in src/ may import this directory. */
import type { Deps, Env } from '../src/env';
import { b64u, hmacHex } from '../src/util';
export interface Target { status: number; delayMs: number; body: string; headers: Record<string, string>; error?: 'network' | 'timeout'; proof: string | null }
const json = (v: unknown, status = 200, headers = {}) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', ...headers } });
export const SHA_A = 'a'.repeat(40);
/** Shaped like a real Actions job log: timestamps, group markers, colour codes and a token that must be removed. */
export const BUILD_LOG = ['##[group]Run pnpm install', 'NPM_TOKEN=npm_' + 'A1b2'.repeat(9), '##[endgroup]', '##[group]Run pnpm typecheck', '\u001b[36mshell: /usr/bin/bash -e {0}\u001b[0m', '##[endgroup]', '$ tsc --noEmit', "src/cart.ts(5,16): error TS2551: Property 'totl' does not exist on type '{ total: number; }'. Did you mean 'total'?", ' ELIFECYCLE  Command failed with exit code 2.', '##[error]Process completed with exit code 2.'].map((l, i) => `2026-01-15T10:00:${String(i).padStart(2, '0')}.0000000Z ${l}`).join('\n');
export class World {
  time: number | null = null; offset = 0;
  targets = new Map<string, Target>(); /** Demo hosts that lead to a real service on this computer. */ real = new Map<string, string>(); requests: { url: string; method: string }[] = []; messages: { to: string; text: string }[] = [];
  channelStatus = 200; channelHeaders: Record<string, string> = {}; channelDown = false;
  user = { id: 1001, login: 'local-developer' };
  github = { repo: { id: 501, full_name: 'local/diagnostics', private: false, fork: false, default_branch: 'main' }, protected: true, headSha: SHA_A, run: { id: 9001, run_attempt: 1, name: 'Diagnostics', path: '.github/workflows/diagnostics.yml', head_branch: 'main', head_sha: SHA_A, event: 'push', status: 'completed', conclusion: 'failure' as string | null, head_repository: { full_name: 'local/diagnostics' } as { full_name: string } | null }, labels: ['ubuntu-latest'], rerun: 'accept' as 'accept' | 'timeout' | 'refuse', rerunCalls: 0, installationUser: 1001 };
  /** Repository content behind the fixture GitHub. Tests change it to create drift. */
  code = { files: { 'src/cart.ts': "import { totals } from './totals';\n\nexport function summary(items: number[]) {\n  const order = totals(items);\n  return order.totl.toFixed(2);\n}\n", 'src/totals.ts': 'export const totals = (items: number[]) => ({ total: items.reduce((a, b) => a + b, 0) });\n' } as Record<string, string>, log: BUILD_LOG, logHost: 'fixture.blob.core.windows.net', logStatus: 200, logToken: false, pulls: [] as { title: string; head: string; base: string; body: string; draft: boolean }[], refs: [] as string[], trees: [] as { path: string; content: string }[], pull: 201, steps: [{ name: 'Set up job', conclusion: 'success' }, { name: 'Install', conclusion: 'success' }, { name: 'Type check', conclusion: 'failure' }] as { name: string; conclusion: string | null }[] };
  now = () => (this.time ?? Date.now()) + this.offset;
  target(host: string): Target { let t = this.targets.get(host); if (!t) this.targets.set(host, (t = { status: 200, delayMs: 180, body: 'ok', headers: {}, proof: null })); return t; }
  deps = (origin = 'https://api.test'): Deps => ({ fetch: this.fetch as typeof fetch, now: this.now, githubWeb: `${origin}/dev/github`, githubApi: 'https://api.github.com', telegramApi: 'https://api.telegram.org' });
  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const u = new URL(typeof input === 'string' || input instanceof URL ? input : input.url), method = init.method ?? 'GET'; this.requests.push({ url: u.href, method });
    const real = this.real.get(u.hostname); if (real) return globalThis.fetch(real + u.pathname + u.search, { method, redirect: 'manual', ...(init.signal ? { signal: init.signal } : {}) });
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
      const g = this.github, k = this.code, blob = (f: string) => [...f].reduce((h, x) => (Math.imul(h, 31) + x.charCodeAt(0)) >>> 0, 7).toString(16).padStart(40, '0'), p = decodeURIComponent(u.pathname), r = `/repos/${g.repo.full_name}`;
      if (p === '/user') return json(this.user);
      if (p === '/user/installations') return json({ installations: g.installationUser === this.user.id ? [{ id: 77, account: { login: 'local' }, permissions: { metadata: 'read', actions: 'read' } }, { id: 78, account: { login: 'local' }, permissions: { metadata: 'read', actions: 'write' } }, { id: 79, account: { login: 'local' }, permissions: { metadata: 'read', contents: 'write', pull_requests: 'write' } }] : [] });
      if (/^\/app\/installations\/\d+\/access_tokens$/.test(p)) return json({ token: 'fixture-installation-token' }, 201);
      if (p === '/installation/repositories' || /^\/user\/installations\/\d+\/repositories$/.test(p)) return json({ repositories: [g.repo] });
      if (p === r) return json(g.repo);
      if (p === `${r}/actions/runs/${g.run.id}`) return json({ ...g.run, html_url: `https://github.com/${g.repo.full_name}/actions/runs/${g.run.id}` });
      if (p === `${r}/actions/runs/${g.run.id}/jobs`) return json({ jobs: [{ id: 4401, name: 'build', status: 'completed', conclusion: g.run.conclusion, started_at: '2026-01-15T09:58:00Z', completed_at: '2026-01-15T10:00:30Z', steps: k.steps, labels: g.labels }] });
      if (p === `${r}/branches/${g.repo.default_branch}`) return json({ protected: g.protected, commit: { sha: g.headSha, commit: { tree: { sha: 'e'.repeat(40) } } } });
      if (p === `${r}/actions/jobs/4401/logs`) return new Response(null, { status: 302, headers: { location: `https://${k.logHost}/logs/4401` } });
      if (p.startsWith(`${r}/contents`)) { const f = p.slice(`${r}/contents/`.length); if (k.files[f] !== undefined) return json({ type: 'file', encoding: 'base64', size: k.files[f].length, sha: blob(k.files[f]), content: btoa(k.files[f]).replace(/(.{60})/g, '$1\n') }); const d = Object.keys(k.files).filter((x) => x.startsWith(f ? `${f}/` : '')); return d.length ? json(d.map((x) => ({ name: x.slice(f ? f.length + 1 : 0).split('/')[0] }))) : json({ message: 'Not Found' }, 404); }
      if (p.startsWith(`${r}/compare/`)) return json({ total_commits: 2, files: [{ filename: 'README.md', additions: 1, deletions: 0 }, { filename: 'src/cart.ts', additions: 3, deletions: 1 }] });
      if (method === 'POST' && p === `${r}/git/trees`) { k.trees.push(...(JSON.parse(String(init.body)) as { tree: { path: string; content: string }[] }).tree); return json({ sha: 'f'.repeat(40) }, 201); }
      if (method === 'POST' && p === `${r}/git/commits`) return json({ sha: 'c'.repeat(40) }, 201);
      if (method === 'POST' && p === `${r}/git/refs`) { k.refs.push((JSON.parse(String(init.body)) as { ref: string }).ref); return json({}, 201); }
      if (method === 'POST' && p === `${r}/pulls`) { if (k.pull !== 201) return json({}, k.pull); k.pulls.push(JSON.parse(String(init.body))); return json({ html_url: `https://github.com/${g.repo.full_name}/pull/${k.pulls.length}`, number: k.pulls.length, draft: true }, 201); }
      if (p === `${r}/actions/runs/${g.run.id}/rerun-failed-jobs` && method === 'POST') { g.rerunCalls++; if (g.rerun === 'timeout') throw new DOMException('timed out', 'TimeoutError'); return g.rerun === 'refuse' ? json({}, 403) : json({}, 201); }
      return json({ message: 'Not Found' }, 404);
    }
    if (u.hostname === this.code.logHost) { this.code.logToken ||= new Headers(init.headers).has('authorization'); return new Response(this.code.log, { status: this.code.logStatus }); }
    throw new TypeError(`Fixture transport blocked ${u.origin}`);
  };
}
let pem: Promise<string> | null = null;
const key = () => (pem ??= (async () => { const k = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair; return `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array((await crypto.subtle.exportKey('pkcs8', k.privateKey)) as ArrayBuffer)))}\n-----END PRIVATE KEY-----`; })());
/** Throwaway values for fixtures. They authenticate nothing outside this process. */
export async function fixtureEnv(e: Env): Promise<Env> {
  const k = await key();
  return { ...e, GITHUB_CLIENT_ID: 'fixture', GITHUB_CLIENT_SECRET: 'fixture', GITHUB_WEBHOOK_SECRET: 'fixture-webhook', TELEGRAM_BOT_TOKEN: '1:fixture', TELEGRAM_WEBHOOK_SECRET: 'fixture-telegram', DATA_ENCRYPTION_KEY: b64u(new Uint8Array(32).fill(7)), ACTIONS_ENABLED: 'true', FIXES_ENABLED: 'true', RETRY_ALLOWLIST: JSON.stringify([{ repo: 'local/diagnostics', workflowPath: '.github/workflows/diagnostics.yml', sha: SHA_A }]),
    GITHUB_APP_ID: '1', GITHUB_APP_SLUG: 'fixture-read', GITHUB_APP_CLIENT_ID: 'fixture', GITHUB_APP_CLIENT_SECRET: 'fixture', GITHUB_APP_PRIVATE_KEY: k, GITHUB_RETRY_APP_ID: '2', GITHUB_RETRY_APP_SLUG: 'fixture-retry', GITHUB_RETRY_APP_CLIENT_ID: 'fixture', GITHUB_RETRY_APP_CLIENT_SECRET: 'fixture', GITHUB_RETRY_APP_PRIVATE_KEY: k, GITHUB_FIX_APP_ID: '3', GITHUB_FIX_APP_SLUG: 'fixture-fix', GITHUB_FIX_APP_CLIENT_ID: 'fixture', GITHUB_FIX_APP_CLIENT_SECRET: 'fixture', GITHUB_FIX_APP_PRIVATE_KEY: k };
}
export async function signedHook(origin: string, event: string, payload: unknown, delivery: string = crypto.randomUUID(), secret = 'fixture-webhook') {
  const body = JSON.stringify(payload);
  return new Request(`${origin}/v1/hooks/github`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': delivery, 'x-hub-signature-256': `sha256=${await hmacHex(secret, new TextEncoder().encode(body).buffer as ArrayBuffer)}` } });
}
