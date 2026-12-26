import { request as httpRequest } from 'node:http';
import type { Push } from '@opspilot/contracts';
import { redact } from '@opspilot/domain/redact';
/** Read-only collectors. The one write in this program is a Jenkins rebuild of a job you listed under allowRebuild. */
export interface Config {
  server: string; token: string;
  jenkins?: { url: string; user: string; apiToken: string; jobs: string[]; allowRebuild?: string[] };
  docker?: { socket?: string; host?: string; include?: string[]; logs?: boolean };
  prometheus?: { url: string; bearerToken?: string; user?: string; password?: string; queries: { key: string; label: string; query: string; unit?: string; warnAbove?: number }[] };
}
export type Fetch = typeof fetch;
const cut = (s: unknown, n: number) => String(s ?? '').slice(0, n), basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`, trim = (u: string) => u.replace(/\/+$/, '');
async function get(f: Fetch, url: string, auth?: string, init: RequestInit = {}) { const r = await f(url, { ...init, redirect: 'manual', headers: { ...(auth ? { authorization: auth } : {}) }, signal: AbortSignal.timeout(15_000) }); if (r.status >= 300) { await r.body?.cancel(); throw new Error(`HTTP ${r.status}`); } return r; }
/** The end of a log, redacted before it leaves this machine. */
export async function tailText(r: Response, keep = 55_000): Promise<{ text: string; partial: boolean }> {
  const rd = r.body?.getReader(); if (!rd) return { text: '', partial: false }; let held = Buffer.alloc(0), total = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; total += value.length; held = Buffer.concat([held, value]); if (held.length > keep * 3) held = held.subarray(held.length - keep * 2); if (total > 50 * 1024 * 1024) { await rd.cancel(); break; } }
  // Redact before cutting, so a secret split by the cut cannot survive as a fragment.
  const all = redact(held.toString('utf8')).text, partial = total > held.length || all.length > keep, text = all.slice(-keep); return { text: partial ? text.slice(text.indexOf('\n') + 1) : text, partial };
}
interface Build { number: number; result: string | null; building: boolean; timestamp: number; duration: number; url: string; actions?: { lastBuiltRevision?: { SHA1?: string; branch?: { name?: string }[] } }[] }
export const jobPath = (name: string) => name.split('/').filter(Boolean).map((s) => `/job/${encodeURIComponent(s)}`).join('');
/** `sent` remembers finished builds, so each log is read and sent once. */
export async function jenkins(cfg: NonNullable<Config['jenkins']>, f: Fetch, sent: Map<string, number>): Promise<Push['builds']> {
  const auth = basic(cfg.user, cfg.apiToken), out: Push['builds'] = []; let logs = 0;
  for (const job of cfg.jobs.slice(0, 15)) {
    const base = trim(cfg.url) + jobPath(job), j = (await (await get(f, `${base}/api/json?tree=builds[number,result,building,timestamp,duration,url,actions[lastBuiltRevision[SHA1,branch[name]]]]{0,5}`, auth)).json()) as { builds?: Build[] };
    for (const b of (j.builds ?? []).slice(0, 5).reverse()) {
      if (out.length >= 10 || b.number <= (sent.get(job) ?? 0)) continue; const rev = b.actions?.find((a) => a.lastBuiltRevision)?.lastBuiltRevision, bad = b.result === 'FAILURE' || b.result === 'UNSTABLE'; if (bad && logs >= 2) break;
      let stages: Push['builds'][number]['stages'] = []; try { const w = (await (await get(f, `${base}/${b.number}/wfapi/describe`, auth)).json()) as { stages?: { name: string; status: string; durationMillis: number }[] }; stages = (w.stages ?? []).slice(0, 40).map((s) => ({ name: cut(s.name, 100), status: cut(s.status, 30), durationMs: Math.max(0, Math.round(s.durationMillis || 0)) })); } catch { /* Freestyle jobs and Jenkins without the stage plugin have none. */ }
      const log = bad ? await tailText(await get(f, `${base}/${b.number}/consoleText`, auth)) : null; if (bad) logs++;
      out.push({ job: cut(job, 150), number: b.number, url: /^https?:/.test(b.url ?? '') ? cut(b.url, 400) : null, result: b.building ? null : ((['SUCCESS', 'FAILURE', 'UNSTABLE', 'ABORTED', 'NOT_BUILT'] as const).find((r) => r === b.result) ?? null), startedAt: b.timestamp, durationMs: Math.max(0, b.duration || 0), branch: rev?.branch?.[0]?.name ? cut(rev.branch[0].name, 150) : null, sha: /^[0-9a-f]{40}$/.test(rev?.SHA1 ?? '') ? rev!.SHA1! : null, stages, log });
    }
  }
  return out;
}
export const markSent = (builds: Push['builds'], sent: Map<string, number>) => { for (const b of builds) if (b.result) sent.set(b.job, Math.max(sent.get(b.job) ?? 0, b.number)); };
export async function rebuild(cfg: Config['jenkins'], f: Fetch, job: string, number: number): Promise<{ ok: boolean; detail: string }> {
  if (!cfg?.allowRebuild?.includes(job) || !cfg.jobs.includes(job)) return { ok: false, detail: 'This job is not listed under allowRebuild in the connector settings. Nothing was started.' };
  const auth = basic(cfg.user, cfg.apiToken), base = trim(cfg.url) + jobPath(job);
  try { const last = (await (await get(f, `${base}/api/json?tree=lastBuild[number]`, auth)).json()) as { lastBuild?: { number: number } }; if (last.lastBuild?.number !== number) return { ok: false, detail: 'A newer build already exists. Nothing was started.' }; } catch (e) { return { ok: false, detail: `Jenkins could not confirm the job: ${(e as Error).message}. Nothing was started.` }; }
  try { const r = await f(`${base}/build`, { method: 'POST', redirect: 'manual', headers: { authorization: auth }, signal: AbortSignal.timeout(15_000) }); await r.body?.cancel(); return r.status === 201 || r.status === 200 || r.status === 302 ? { ok: true, detail: 'Jenkins queued a new build.' } : { ok: false, detail: `Jenkins refused the build (HTTP ${r.status}).` }; } catch { return { ok: true, detail: 'Jenkins did not confirm. The next build will show whether it started.' }; }
}

/* Docker */
export type DockerGet = (path: string) => Promise<Buffer>;
export function dockerClient(cfg: NonNullable<Config['docker']>): DockerGet {
  const socketPath = cfg.socket ?? (process.platform === 'win32' ? '//./pipe/docker_engine' : '/var/run/docker.sock'), at = cfg.host ? new URL(cfg.host.replace(/^tcp:/, 'http:')) : null;
  return (path) => new Promise((ok, no) => { const r = httpRequest({ ...(at ? { host: at.hostname, port: at.port || 2375 } : { socketPath }), path, method: 'GET', timeout: 10_000 }, (res) => { const parts: Buffer[] = []; let n = 0; res.on('data', (d: Buffer) => { n += d.length; if (n > 2_000_000) r.destroy(new Error('Reply too large')); else parts.push(d); }); res.on('end', () => (res.statusCode === 200 ? ok(Buffer.concat(parts)) : no(new Error(`Docker answered HTTP ${res.statusCode}`)))); res.on('error', no); }); r.on('timeout', () => r.destroy(new Error('Docker did not answer'))); r.on('error', no); r.end(); });
}
/** Docker frames non-TTY logs with an 8-byte header per chunk. */
export function deframe(b: Buffer): string { if (b.length < 8 || b[0]! > 2 || b[1] || b[2] || b[3]) return b.toString('utf8'); const out: Buffer[] = []; for (let i = 0; i + 8 <= b.length; ) { const n = b.readUInt32BE(i + 4); out.push(b.subarray(i + 8, i + 8 + n)); i += 8 + n; } return Buffer.concat(out).toString('utf8'); }
interface Inspect { Name: string; RestartCount: number; Config: { Image: string }; State: { Status: string; ExitCode: number; OOMKilled: boolean; StartedAt: string; Health?: { Status: string } } }
export async function docker(cfg: NonNullable<Config['docker']>, read: DockerGet): Promise<NonNullable<Push['containers']>> {
  const list = JSON.parse((await read('/containers/json?all=1')).toString()) as { Id: string; Names: string[] }[], out: NonNullable<Push['containers']> = [];
  for (const c of list.map((x) => ({ id: x.Id, name: (x.Names[0] ?? x.Id.slice(0, 12)).replace(/^\//, '') })).filter((x) => !cfg.include?.length || cfg.include.includes(x.name)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 40)) {
    let i: Inspect; try { i = JSON.parse((await read(`/containers/${c.id}/json`)).toString()) as Inspect; } catch { continue; } const s = i.State, running = s.Status === 'running'; let used: number | null = null, limit: number | null = null, log: string | null = null;
    if (running) try { const m = (JSON.parse((await read(`/containers/${c.id}/stats?stream=false&one-shot=true`)).toString()) as { memory_stats?: { usage?: number; limit?: number } }).memory_stats; used = m?.usage ?? null; limit = m?.limit ?? null; } catch { /* Memory stays unknown. */ }
    if (cfg.logs && (!running || s.Health?.Status === 'unhealthy') && (s.ExitCode || s.OOMKilled || running || s.Status === 'restarting')) try { log = redact(deframe(await read(`/containers/${c.id}/logs?stdout=1&stderr=1&tail=80`))).text.slice(-7500); } catch { /* No log. */ }
    const at = Date.parse(s.StartedAt); out.push({ name: cut(c.name, 120), image: cut(i.Config.Image, 200), state: cut(s.Status, 20), health: s.Health && s.Health.Status !== 'none' ? cut(s.Health.Status, 20) : null, restarts: i.RestartCount ?? 0, exitCode: running ? null : s.ExitCode, oomKilled: !!s.OOMKilled, memoryBytes: used, memoryLimit: limit, startedAt: at > 0 ? at : null, log });
  }
  return out;
}
export async function prometheus(cfg: NonNullable<Config['prometheus']>, f: Fetch, now: number): Promise<Push['metrics']> {
  const auth = cfg.bearerToken ? `Bearer ${cfg.bearerToken}` : cfg.user ? basic(cfg.user, cfg.password ?? '') : undefined, out: Push['metrics'] = [];
  for (const q of cfg.queries.slice(0, 6)) {
    const r = (await (await get(f, `${trim(cfg.url)}/api/v1/query?query=${encodeURIComponent(q.query)}`, auth)).json()) as { status: string; data?: { resultType: string; result: unknown } }; if (r.status !== 'success') throw new Error(`Query “${q.key}” failed`);
    // Only one number can be shown. Several series mean the query needs an aggregate, so the value stays empty.
    const d = r.data, v = d?.resultType === 'scalar' ? (d.result as [number, string])[1] : Array.isArray(d?.result) && d.result.length === 1 ? (d.result[0] as { value: [number, string] }).value[1] : null, n = v === null ? NaN : Number(v); out.push({ key: q.key, label: cut(q.label, 80), query: cut(q.query, 500), unit: cut(q.unit, 12), warnAbove: q.warnAbove ?? null, value: Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null, at: now });
  }
  return out;
}
