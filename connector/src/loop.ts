import { randomUUID } from 'node:crypto';
import type { Push, PushReply } from '@opspilot/contracts';
import { docker, dockerClient, jenkins, markSent, prometheus, rebuild, type Config, type DockerGet, type Fetch } from './sources';
export const VERSION = '1.0.0';
export interface State { sent: Map<string, number>; results: Push['results'] }
export function checkConfig(v: unknown): Config {
  const c = v as Config, bad = (m: string): never => { throw new Error(m); }; if (!c || typeof c !== 'object') bad('The settings file is empty.'); let u: URL | null = null; try { u = new URL(c.server); } catch { /* handled below */ }
  if (!u || (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname))) bad('"server" must be the https address shown when you created the connector.'); if (!/^opc_[\w-]{43}$/.test(c.token ?? '')) bad('"token" must be the connector token, which starts with opc_.');
  if (!c.jenkins && !c.docker && !c.prometheus) bad('Turn on at least one of "jenkins", "docker" or "prometheus".'); if (c.jenkins && (!c.jenkins.url || !c.jenkins.user || !c.jenkins.apiToken || !Array.isArray(c.jenkins.jobs))) bad('"jenkins" needs url, user, apiToken and jobs.');
  if (c.prometheus && (!c.prometheus.url || !Array.isArray(c.prometheus.queries) || c.prometheus.queries.some((q) => !/^[\w.-]{1,60}$/.test(q.key) || !q.label || !q.query))) bad('"prometheus" needs url and queries, each with key, label and query.'); return c;
}
/** One round: read what is configured, send one batch, and carry out approved rebuilds. A source that fails is reported and does not stop the others. */
export async function round(cfg: Config, st: State, f: Fetch = fetch, dock: DockerGet | null = cfg.docker ? dockerClient(cfg.docker) : null, now = Date.now()): Promise<{ next: number; summary: string }> {
  const sources: Push['sources'] = [], note = (kind: Push['sources'][number]['kind'], e: unknown, ok: string) => sources.push(e ? { kind, state: 'error', detail: ((e as Error).cause as Error | undefined)?.message?.slice(0, 180) || (e as Error).message.slice(0, 180) } : { kind, state: 'ok', detail: ok });
  let builds: Push['builds'] = [], containers: Push['containers'] = null, metrics: Push['metrics'] = [];
  if (cfg.jenkins) try { builds = await jenkins(cfg.jenkins, f, st.sent); note('jenkins', null, `${cfg.jenkins.jobs.length} jobs`); } catch (e) { note('jenkins', e, ''); }
  if (cfg.docker && dock) try { containers = await docker(cfg.docker, dock); note('docker', null, `${containers.length} containers`); } catch (e) { note('docker', e, ''); }
  if (cfg.prometheus) try { metrics = await prometheus(cfg.prometheus, f, now); note('prometheus', null, `${metrics.length} queries`); } catch (e) { note('prometheus', e, ''); }
  const results = st.results.slice(0, 10), body: Push = { batchId: randomUUID(), sentAt: now, version: VERSION, sources, builds, containers, metrics, results };
  const r = await f(cfg.server, { method: 'POST', redirect: 'manual', headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  if (r.status !== 200) { const t = await r.text(); let m = ''; try { m = (JSON.parse(t) as { error?: { message?: string } }).error?.message ?? ''; } catch { /* not JSON */ } throw Object.assign(new Error(`OpsPilot answered HTTP ${r.status}. ${m}`), { status: r.status }); }
  markSent(builds, st.sent); st.results = st.results.slice(results.length); const reply = (await r.json()) as PushReply;
  for (const x of reply.commands) st.results.push({ commandId: x.id, ...(await rebuild(cfg.jenkins, f, x.job, x.number)) });
  return { next: st.results.length ? 5 : Math.max(20, reply.nextInSeconds), summary: `${sources.map((s) => `${s.kind} ${s.state === 'ok' ? s.detail : `error: ${s.detail}`}`).join(', ')}. Sent ${builds.length} builds.${reply.commands.length ? ` Handled ${reply.commands.length} approved rebuilds.` : ''}` };
}
