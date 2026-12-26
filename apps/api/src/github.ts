import type { RetryAllow, RunFacts } from '@opspilot/domain';
import type { Ctx } from './env';
import { b64u, HttpError, unb64 } from './util';
export type AppKind = 'github' | 'github_retry' | 'github_fix';
export const PERMISSIONS: Record<AppKind, Record<string, string>> = { github: { metadata: 'read', contents: 'read', deployments: 'read', actions: 'read' }, github_retry: { metadata: 'read', contents: 'read', actions: 'write' }, github_fix: { metadata: 'read', contents: 'write', pull_requests: 'write' } };
export function appConfig(c: Pick<Ctx, 'env'>, kind: AppKind) {
  const e = c.env, r = kind === 'github' ? { id: e.GITHUB_APP_ID, slug: e.GITHUB_APP_SLUG, clientId: e.GITHUB_APP_CLIENT_ID, clientSecret: e.GITHUB_APP_CLIENT_SECRET, key: e.GITHUB_APP_PRIVATE_KEY } : kind === 'github_fix' ? { id: e.GITHUB_FIX_APP_ID, slug: e.GITHUB_FIX_APP_SLUG, clientId: e.GITHUB_FIX_APP_CLIENT_ID, clientSecret: e.GITHUB_FIX_APP_CLIENT_SECRET, key: e.GITHUB_FIX_APP_PRIVATE_KEY } : { id: e.GITHUB_RETRY_APP_ID, slug: e.GITHUB_RETRY_APP_SLUG, clientId: e.GITHUB_RETRY_APP_CLIENT_ID, clientSecret: e.GITHUB_RETRY_APP_CLIENT_SECRET, key: e.GITHUB_RETRY_APP_PRIVATE_KEY };
  return Object.values(r).every(Boolean) ? (r as Record<keyof typeof r, string>) : null;
}
export function requireApp(c: Ctx, kind: AppKind) { const a = appConfig(c, kind); if (!a) throw new HttpError(503, 'not_configured', kind === 'github' ? 'The operator has not configured the GitHub App.' : kind === 'github_fix' ? 'The operator has not configured the separate app for pull requests.' : 'The operator has not configured the separate retry app.'); return a; }
const HEAD = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'OpsPilot/3.0' };
export class ProviderError extends Error { constructor(readonly status: number, readonly ambiguous: boolean) { super(`GitHub returned ${status || 'no response'}`); } }
export async function gh<T>(c: Ctx, path: string, token: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; data: T }> {
  let res: Response;
  try { res = await c.deps.fetch(c.deps.githubApi + path, { method: init.method ?? 'GET', redirect: 'manual', headers: { ...HEAD, authorization: `Bearer ${token}`, ...(init.body ? { 'content-type': 'application/json' } : {}) }, body: init.body ? JSON.stringify(init.body) : null, signal: AbortSignal.timeout(10_000) }); }
  catch { throw new ProviderError(0, true); }
  if (!res.ok) { await res.body?.cancel(); throw new ProviderError(res.status, res.status >= 500); }
  const text = await res.text(); return { status: res.status, data: (text ? JSON.parse(text) : null) as T };
}
function der(pem: string): Uint8Array {
  const raw = unb64(pem.replace(/-----[^-]+-----/g, '').replace(/\\n|\s/g, ''));
  if (!pem.includes('RSA PRIVATE KEY')) return raw;
  // GitHub issues PKCS#1 keys. WebCrypto needs them wrapped as PKCS#8.
  const len = (n: number) => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]), tlv = (t: number, b: number[]) => [t, ...len(b.length), ...b];
  return new Uint8Array(tlv(0x30, [2, 1, 0, 0x30, 13, 6, 9, 0x2a, 0x86, 0x48, 0x86, 0xf7, 13, 1, 1, 1, 5, 0, ...tlv(4, [...raw])]));
}
export async function appJwt(id: string, pem: string, now: number) {
  const j = (o: unknown) => b64u(new TextEncoder().encode(JSON.stringify(o))), s = Math.floor(now / 1000);
  const body = `${j({ alg: 'RS256', typ: 'JWT' })}.${j({ iat: s - 60, exp: s + 540, iss: id })}`;
  const k = await crypto.subtle.importKey('pkcs8', der(pem), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  return `${body}.${b64u(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', k, new TextEncoder().encode(body)))}`;
}
/** Short-lived token limited to the listed repositories and permissions. It is never stored. */
export async function installationToken(c: Ctx, kind: AppKind, installationId: string, repoIds: string[] = [], permissions = PERMISSIONS[kind]) {
  const a = requireApp(c, kind);
  return (await gh<{ token: string }>(c, `/app/installations/${encodeURIComponent(installationId)}/access_tokens`, await appJwt(a.id, a.key, c.now), { method: 'POST', body: { permissions, ...(repoIds.length ? { repository_ids: repoIds.map(Number) } : {}) } })).data.token;
}
export async function exchangeCode(c: Ctx, clientId: string, clientSecret: string, code: string, verifier?: string, redirectUri?: string): Promise<string | null> {
  try {
    const res = await c.deps.fetch(`${c.deps.githubWeb}/login/oauth/access_token`, { method: 'POST', redirect: 'manual', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, ...(verifier ? { code_verifier: verifier } : {}), ...(redirectUri ? { redirect_uri: redirectUri } : {}) }), signal: AbortSignal.timeout(10_000) });
    const j = (await res.json()) as { access_token?: string }; return j.access_token ?? null;
  } catch { return null; }
}
export function allowlist(c: Ctx): RetryAllow[] {
  try { const v: unknown = JSON.parse(c.env.RETRY_ALLOWLIST || '[]'); return Array.isArray(v) ? v.filter((x): x is RetryAllow => !!x && typeof x.repo === 'string' && typeof x.workflowPath === 'string' && /^[0-9a-f]{40}$/.test(x.sha)) : []; } catch { return []; }
}
interface GhRun { id: number; run_attempt: number; name: string; path: string; head_branch: string; head_sha: string; event: string; status: string; conclusion: string | null; html_url: string; head_repository: { full_name: string } | null }
interface GhRepo { full_name: string; private: boolean; fork: boolean; default_branch: string }
export async function runFacts(c: Ctx, token: string, repo: string, runId: string): Promise<{ facts: RunFacts; attempt: number; workflow: string }> {
  const [r, run, jobs] = await Promise.all([gh<GhRepo>(c, `/repos/${repo}`, token), gh<GhRun>(c, `/repos/${repo}/actions/runs/${runId}`, token), gh<{ jobs: { labels: string[] }[] }>(c, `/repos/${repo}/actions/runs/${runId}/jobs?per_page=100`, token)]);
  const br = (await gh<{ protected: boolean; commit: { sha: string } }>(c, `/repos/${repo}/branches/${encodeURIComponent(r.data.default_branch)}`, token)).data;
  const d = run.data, hosted = /^(?:ubuntu|windows|macos)-(?:latest|\d+(?:\.\d+)?)$/;
  return { attempt: d.run_attempt, workflow: d.name, facts: { repoFullName: r.data.full_name, repoPrivate: r.data.private, repoFork: r.data.fork, defaultBranch: r.data.default_branch, defaultBranchProtected: br.protected, currentDefaultSha: br.commit.sha, headBranch: d.head_branch, headSha: d.head_sha, headRepoFullName: d.head_repository?.full_name ?? null, event: d.event, workflowPath: d.path, status: d.status, conclusion: d.conclusion, selfHosted: !jobs.data.jobs.length || jobs.data.jobs.some((j) => j.labels.length !== 1 || !hosted.test(j.labels[0]!)) } };
}
