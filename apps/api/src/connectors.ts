import { allows, DAY, MINUTE, redact, type GuardLevel } from '@opspilot/domain';
import { analyse } from '@opspilot/domain/analyse';
import { devops, type Alert, type Connector, type Container, type Metric, type Push, type PushReply } from '@opspilot/contracts';
import type { Ctx } from './env';
import { isFailed, markFixed, RUN, saveJobs, storeAnalysis, upsertRun, type RunRow } from './pipelines';
import { bump, level, memoryLimit } from './quota';
import { pMove, settleReruns } from './reruns';
import type { H } from './router';
import { all, audit, HttpError, iso, isoN, isUnique, newId, one, random, readCapped, sha256 } from './util';
/** Push only. OpsPilot never opens a connection to Jenkins, Docker, Prometheus or Grafana. */
export const STALE = 20 * MINUTE;
interface ConRow { id: string; owner_id: string; kind: 'agent' | 'grafana'; name: string; sources: string; last_seen_at: number | null; version: string | null; created_at: number }
const EVERY: Record<GuardLevel, number> = { normal: 120, conserve: 300, freeze: 900, reserve: 3600, exhausted: 3600 };
export const conDto = (k: ConRow, now: number): Connector => ({ id: k.id, kind: k.kind, name: k.name, state: !k.last_seen_at ? 'waiting' : k.kind === 'agent' && k.last_seen_at < now - STALE ? 'stale' : 'online', lastSeenAt: isoN(k.last_seen_at), version: k.version, sources: JSON.parse(k.sources) as Connector['sources'], createdAt: iso(k.created_at) });
export const connectorRows = (c: Ctx, owner: string) => all<ConRow>(c.db, 'SELECT * FROM connectors WHERE owner_id=? AND revoked_at IS NULL ORDER BY created_at LIMIT 10', owner);
export async function createConnector(c: H, kind: 'agent' | 'grafana', name: string) {
  const mine = await connectorRows(c, c.owner); if (mine.some((k) => k.kind === kind)) throw new HttpError(429, 'quota_exceeded', kind === 'agent' ? 'One local connector is allowed. It can read Jenkins, Docker and Prometheus together.' : 'One Grafana webhook is allowed. Any number of alert rules can use it.');
  if (kind === 'agent' && (await one<{ n: number }>(c.db, "SELECT COUNT(*) AS n FROM connectors WHERE kind='agent' AND revoked_at IS NULL"))!.n >= Math.max(1, Math.min(10, Number(c.env.CONNECTOR_CAP) || 3))) throw new HttpError(429, 'capacity_full', 'Every connector place on the free allowance is taken.');
  const id = newId(), token = `${kind === 'agent' ? 'opc' : 'opg'}_${random(32)}`; await c.db.batch([c.db.prepare('INSERT INTO connectors (id,owner_id,kind,name,secret_hash,created_at) VALUES (?,?,?,?,?,?)').bind(id, c.owner, kind, name, await sha256(token), c.now), audit(c.db, c.owner, c.owner, 'connector.create', id, 'ok', c.now)]);
  return { connector: conDto((await one<ConRow>(c.db, 'SELECT * FROM connectors WHERE id=?', id))!, c.now), token, endpoint: `${c.env.API_ORIGIN}/v1/hooks/${kind === 'agent' ? 'connector' : 'grafana'}` };
}
async function authorise(c: H, kind: 'agent' | 'grafana'): Promise<ConRow> {
  const t = /^Bearer (op[cg]_[A-Za-z0-9_-]{43})$/.exec(c.req.headers.get('authorization') ?? '')?.[1]; if (!t) { memoryLimit(`hook:${await sha256(c.ip)}`, c.now, 30); throw new HttpError(401, 'unauthorized', 'Send the connector token as a Bearer token.'); }
  const h = await sha256(t); memoryLimit(`hook:${h}`, c.now, 12); const k = await one<ConRow>(c.db, 'SELECT k.* FROM connectors k JOIN users u ON u.id=k.owner_id AND u.deleted_at IS NULL WHERE k.secret_hash=? AND k.kind=? AND k.revoked_at IS NULL', h, kind); if (!k) { memoryLimit(`hook:${await sha256(c.ip)}`, c.now, 30); throw new HttpError(401, 'unauthorized', 'This token is not valid. It may have been revoked.'); } return k;
}
async function payload(c: H, max: number): Promise<unknown> { const { bytes, truncated } = await readCapped(c.req, max); if (truncated) throw new HttpError(413, 'too_large', `The payload is larger than ${max / 1024} KiB.`); try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new HttpError(400, 'bad_request', 'Invalid JSON.'); } }
const clean = (s: string, n: number) => redact(s).text.slice(0, n), https = (u: string | null | undefined) => { try { const x = new URL(u ?? ''); return /^https?:$/.test(x.protocol) && !x.username && !x.password ? x.href.slice(0, 400) : null; } catch { return null; } };
export const containerStatus = (x: { state: string; health: string | null; exit_code: number | null; oom: number | boolean }): Container['status'] => (x.state === 'running' ? (x.health === 'unhealthy' ? 'degraded' : x.health === 'starting' ? 'unknown' : 'healthy') : ['restarting', 'dead'].includes(x.state) || x.oom || (x.state === 'exited' && !!x.exit_code) ? 'down' : 'unknown');
const RESULT = { SUCCESS: 'success', FAILURE: 'failure', UNSTABLE: 'unstable', ABORTED: 'cancelled', NOT_BUILT: 'skipped' } as const;

export async function receivePush(c: H): Promise<Response> {
  const k = await authorise(c, 'agent'), p0 = devops.push.safeParse(await payload(c, 512 * 1024)); if (!p0.success) throw new HttpError(400, 'bad_request', `The batch does not match the connector contract at ${p0.error.issues[0]?.path.join('.') || 'the root'}.`); const p: Push = p0.data, o = k.owner_id;
  if (Math.abs(c.now - p.sentAt) > 10 * MINUTE) throw new HttpError(400, 'bad_request', 'The connector clock is wrong by more than ten minutes.');
  const l = await level(c), st: D1PreparedStatement[] = [c.db.prepare("INSERT INTO deliveries (provider,external_delivery_id,received_at) VALUES ('connector',?,?)").bind(`${k.id}:${p.batchId}`, c.now), c.db.prepare('UPDATE connectors SET last_seen_at=?, version=?, sources=? WHERE id=?').bind(c.now, p.version, JSON.stringify(p.sources.map((s) => ({ ...s, detail: clean(s.detail, 200) }))), k.id)], logs: { id: string; text: string; partial: boolean; stage: string | null; step: string | null }[] = [];
  if (l !== 'exhausted') {
    for (const b of p.builds) {
      const ext = String(b.number), old = await one<{ id: string; status: string; log_state: string }>(c.db, "SELECT id, status, log_state FROM pipeline_runs WHERE owner_id=? AND provider='jenkins' AND source=? AND external_id=?", o, b.job, ext), conclusion = b.result ? RESULT[b.result] : null, bad = isFailed(conclusion), id = old?.id ?? newId(); if (old?.status === 'completed' && !(b.log && old.log_state !== 'ready')) continue;
      const stage = b.stages.find((s) => /^(?:FAILED|UNSTABLE)$/.test(s.status))?.name ?? null, done = b.startedAt + b.durationMs, i = { provider: 'jenkins' as const, source: b.job, repoRef: null, connectorId: k.id, externalId: ext, attempt: 1, name: b.job, branch: b.branch?.replace(/^(?:refs\/remotes\/)?origin\//, '') ?? null, sha: b.sha, status: conclusion ? ('completed' as const) : ('running' as const), conclusion, url: https(b.url), startedAt: b.startedAt, finishedAt: conclusion ? done : null, at: conclusion ? Math.min(done, c.now) : Math.min(b.startedAt, c.now), logState: bad ? (b.log ? ('pending' as const) : ('unavailable' as const)) : ('none' as const) };
      st.push(upsertRun(c, o, i, id), ...saveJobs(c, o, id, 1, b.stages.map((s, n) => ({ id: `stage-${n}`, name: s.name, status: s.status === 'IN_PROGRESS' ? 'running' : 'completed', conclusion: ({ SUCCESS: 'success', FAILED: 'failure', UNSTABLE: 'unstable', ABORTED: 'cancelled', NOT_EXECUTED: 'skipped' } as Record<string, string>)[s.status] ?? null, startedAt: null, finishedAt: null, steps: [] }))));
      if (bad && b.log) logs.push({ id, text: b.log.text, partial: b.log.partial, stage, step: null }); if (conclusion) st.push(...(await settleReruns(c, o, 'jenkins', b.job, ext, 1, conclusion))); if (conclusion === 'success') st.push(markFixed(c, o, i));
    }
    if (p.containers) {
      const old = new Map((await all<{ name: string; state: string; health: string | null; restarts: number; exit_code: number | null; memory_bytes: number | null; image: string; bad_since: number | null }>(c.db, 'SELECT * FROM containers WHERE connector_id=?', k.id)).map((x) => [x.name, x]));
      for (const x of p.containers) {
        const was = old.get(x.name); old.delete(x.name); const moved = (a: number | null | undefined, b: number | null) => (a == null || b == null ? a !== b : Math.abs(a - b) > Math.max(a, 1) * 0.1);
        // Unchanged containers cost no write.
        if (was && was.state === x.state && was.health === x.health && was.restarts === x.restarts && was.exit_code === x.exitCode && was.image === x.image && !moved(was.memory_bytes, x.memoryBytes)) continue; const bad = ['down', 'degraded'].includes(containerStatus({ state: x.state, health: x.health, exit_code: x.exitCode, oom: x.oomKilled }));
        st.push(c.db.prepare('INSERT INTO containers (id,owner_id,connector_id,name,image,state,health,restarts,exit_code,oom,memory_bytes,memory_limit,started_at,bad_since,excerpt,observed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (connector_id,name) DO UPDATE SET image=excluded.image, state=excluded.state, health=excluded.health, restarts=excluded.restarts, exit_code=excluded.exit_code, oom=excluded.oom, memory_bytes=excluded.memory_bytes, memory_limit=excluded.memory_limit, started_at=excluded.started_at, bad_since=excluded.bad_since, excerpt=COALESCE(excluded.excerpt,CASE WHEN excluded.bad_since IS NULL THEN NULL ELSE excerpt END), observed_at=excluded.observed_at').bind(newId(), o, k.id, x.name, clean(x.image, 200), x.state, x.health, x.restarts, x.exitCode, x.oomKilled ? 1 : 0, x.memoryBytes, x.memoryLimit, x.startedAt, bad ? (was?.bad_since ?? c.now) : null, bad && x.log ? clean(x.log, 6000) : null, c.now));
      }
      for (const name of old.keys()) st.push(c.db.prepare('DELETE FROM containers WHERE connector_id=? AND name=?').bind(k.id, name));
    }
    for (const raw of p.metrics) {
      const m = { ...raw, value: raw.value === null ? null : Math.round(raw.value * 1000) / 1000 };
      const was = await one<{ points: string; breach_since: number | null }>(c.db, 'SELECT points, breach_since FROM metrics WHERE connector_id=? AND key=?', k.id, m.key), pts = [...(was ? (JSON.parse(was.points) as [number, number | null][]) : []), [c.now, m.value] as [number, number | null]].slice(-144), over = m.warnAbove !== null && m.value !== null && m.value > m.warnAbove;
      st.push(c.db.prepare('INSERT INTO metrics (id,owner_id,connector_id,key,label,query,unit,warn_above,points,last_value,breach_since,observed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (connector_id,key) DO UPDATE SET label=excluded.label, query=excluded.query, unit=excluded.unit, warn_above=excluded.warn_above, points=excluded.points, last_value=excluded.last_value, breach_since=excluded.breach_since, observed_at=excluded.observed_at').bind(newId(), o, k.id, m.key, m.label, clean(m.query, 500), m.unit, m.warnAbove, JSON.stringify(pts), m.value, over ? (was?.breach_since ?? c.now) : null, c.now));
    }
    if (p.metrics.length) st.push(c.db.prepare(`DELETE FROM metrics WHERE connector_id=? AND key NOT IN (${p.metrics.map(() => '?').join(',')})`).bind(k.id, ...p.metrics.map((m) => m.key)));
  }
  for (const r of p.results) if (await one(c.db, "SELECT 1 AS x FROM pipeline_actions WHERE id=? AND owner_id=? AND kind='jenkins.rebuild'", r.commandId, o)) st.push(pMove(c, r.commandId, ['executing'], r.ok ? 'accepted' : 'failed', clean(r.detail, 200), r.ok ? c.now + 10 * MINUTE : null));
  st.push(bump(c, 'writes', st.length + 4), bump(c, 'reads', 200), bump(c, 'requests', 1));
  let fresh = true; try { await c.db.batch(st); } catch (e) { if (!isUnique(e) || !/deliveries/.test(String(e))) throw e; fresh = false; }
  if (fresh) for (const g of logs.slice(0, 2)) { const r = await one<RunRow>(c.db, `${RUN} WHERE p.id=?`, g.id); if (r) await storeAnalysis(c, r, g, false); }
  // A command is marked as sent before it leaves, so a lost reply can never start a second build.
  const due = fresh ? await all<{ id: string; job: string; external_id: string }>(c.db, "SELECT a.id, p.source AS job, a.external_id FROM pipeline_actions a JOIN pipeline_runs p ON p.id=a.run_id WHERE a.owner_id=? AND a.kind='jenkins.rebuild' AND a.state='approved' AND p.connector_id=? LIMIT 3", o, k.id) : [], commands: PushReply['commands'] = [];
  for (const a of due) if ((await pMove(c, a.id, ['approved'], 'executing', 'Sent to the connector.', c.now + 10 * MINUTE).run()).meta.changes) commands.push({ id: a.id, kind: 'jenkins.rebuild', job: a.job, number: Number(a.external_id) });
  const waiting = await one(c.db, "SELECT 1 AS x FROM pipeline_actions WHERE owner_id=? AND kind='jenkins.rebuild' AND ((state='proposed' AND expires_at>?) OR state IN ('executing','accepted')) AND created_at>? LIMIT 1", o, c.now, c.now - 30 * MINUTE);
  return Response.json(devops.pushReply.parse({ commands, nextInSeconds: waiting && allows(l).manualProbe ? 20 : EVERY[l] }) satisfies PushReply);
}
export async function receiveGrafana(c: H): Promise<Response> {
  const k = await authorise(c, 'grafana'), p = devops.grafana.safeParse(await payload(c, 256 * 1024)); if (!p.success) throw new HttpError(400, 'bad_request', 'This is not a Grafana alerting webhook payload.'); if ((await level(c)) === 'exhausted') throw new HttpError(429, 'quota_exceeded', 'The free allowance is used for today.', { retryAfterSeconds: 3600 });
  const st = [c.db.prepare("UPDATE connectors SET last_seen_at=?, version='webhook' WHERE id=?").bind(c.now, k.id)];
  for (const a of p.data.alerts) {
    const s = Date.parse(a.startsAt), e = Date.parse(a.endsAt ?? ''); if (!Number.isFinite(s)) continue; const sev = String(a.labels.severity ?? '').toLowerCase(), labels = Object.fromEntries(Object.entries(a.labels).slice(0, 12).map(([n, v]) => [n.slice(0, 60), clean(v, 120)]));
    st.push(c.db.prepare('INSERT INTO alerts (id,owner_id,connector_id,fingerprint,name,summary,severity,state,labels,url,starts_at,ends_at,observed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (connector_id,fingerprint,starts_at) DO UPDATE SET state=CASE state WHEN \'resolved\' THEN state ELSE excluded.state END, summary=excluded.summary, ends_at=COALESCE(excluded.ends_at,ends_at), observed_at=excluded.observed_at').bind(newId(), k.owner_id, k.id, a.fingerprint, clean(a.labels.alertname ?? 'Unnamed alert', 120), clean(a.annotations.summary ?? a.annotations.description ?? 'Grafana sent no summary.', 400), /crit|page|high|p1/.test(sev) ? 'critical' : /info|low/.test(sev) ? 'info' : 'warning', a.status, JSON.stringify(labels), https(a.generatorURL), Math.min(s, c.now), a.status === 'resolved' ? (Number.isFinite(e) && e > 0 ? Math.min(e, c.now) : c.now) : null, c.now));
  }
  await c.db.batch([...st, bump(c, 'writes', st.length), bump(c, 'requests', 1)]); return new Response(null, { status: 202 });
}

/* Reads */
type Linked = { mon: string | null; service: string | null };
export async function containers(c: Ctx, owner: string): Promise<Container[]> {
  const r = await all<Linked & { id: string; name: string; image: string; state: string; health: string | null; restarts: number; exit_code: number | null; oom: number; memory_bytes: number | null; memory_limit: number | null; started_at: number | null; bad_since: number | null; excerpt: string | null; observed_at: number; seen: number | null }>(c.db, "SELECT x.*, k.last_seen_at AS seen, l.monitor_id AS mon, m.name AS service FROM containers x JOIN connectors k ON k.id=x.connector_id AND k.revoked_at IS NULL LEFT JOIN links l ON l.owner_id=x.owner_id AND l.kind='container' AND l.key=x.name LEFT JOIN monitors m ON m.id=l.monitor_id WHERE x.owner_id=? ORDER BY x.bad_since IS NULL, x.name LIMIT 40", owner);
  return r.map((x) => ({ id: x.id, name: x.name, image: x.image, state: x.state, health: x.health, restarts: x.restarts, exitCode: x.exit_code, oomKilled: !!x.oom, memoryBytes: x.memory_bytes, memoryLimit: x.memory_limit, startedAt: isoN(x.started_at), badSince: isoN(x.bad_since), excerpt: x.excerpt, findings: x.excerpt ? analyse(x.excerpt).findings.slice(0, 3) : [], monitorId: x.mon, service: x.service, status: (x.seen ?? 0) < c.now - STALE ? 'unknown' : containerStatus(x), at: iso(x.seen ?? x.observed_at) }));
}
export async function metrics(c: Ctx, owner: string): Promise<Metric[]> {
  const r = await all<Linked & { id: string; key: string; label: string; query: string; unit: string; warn_above: number | null; points: string; last_value: number | null; breach_since: number | null; observed_at: number }>(c.db, "SELECT x.*, l.monitor_id AS mon, m.name AS service FROM metrics x JOIN connectors k ON k.id=x.connector_id AND k.revoked_at IS NULL LEFT JOIN links l ON l.owner_id=x.owner_id AND l.kind='metric' AND l.key=x.key LEFT JOIN monitors m ON m.id=l.monitor_id WHERE x.owner_id=? ORDER BY x.label LIMIT 12", owner);
  return r.map((x) => ({ id: x.id, key: x.key, label: x.label, query: x.query, unit: x.unit, warnAbove: x.warn_above, value: x.last_value, points: (JSON.parse(x.points) as [number, number | null][]).map(([t, value]) => ({ at: iso(t), value })), breachSince: isoN(x.breach_since), monitorId: x.mon, service: x.service, stale: x.observed_at < c.now - STALE, at: iso(x.observed_at) }));
}
export async function alerts(c: Ctx, owner: string): Promise<Alert[]> {
  const r = await all<Linked & { id: string; name: string; summary: string; severity: Alert['severity']; state: Alert['state']; labels: string; url: string | null; starts_at: number; ends_at: number | null }>(c.db, "SELECT x.*, l.monitor_id AS mon, m.name AS service FROM alerts x JOIN connectors k ON k.id=x.connector_id AND k.revoked_at IS NULL LEFT JOIN links l ON l.owner_id=x.owner_id AND l.kind='alert' AND l.key=x.name LEFT JOIN monitors m ON m.id=l.monitor_id WHERE x.owner_id=? ORDER BY x.state='firing' DESC, x.starts_at DESC LIMIT 40", owner);
  return r.map((x) => ({ id: x.id, name: x.name, summary: x.summary, severity: x.severity, state: x.state, labels: JSON.parse(x.labels) as Record<string, string>, url: x.url, startsAt: iso(x.starts_at), endsAt: isoN(x.ends_at), monitorId: x.mon, service: x.service }));
}
/** Keeps connector data inside a small, fixed amount of storage. */
export const prune = (c: Ctx) => [c.db.prepare("DELETE FROM pipeline_runs WHERE id IN (SELECT id FROM (SELECT id, observed_at, ROW_NUMBER() OVER (PARTITION BY owner_id ORDER BY observed_at DESC) AS rn FROM pipeline_runs) WHERE rn>200 OR observed_at<? LIMIT 200)").bind(c.now - 30 * DAY), c.db.prepare("DELETE FROM alerts WHERE id IN (SELECT id FROM alerts WHERE state='resolved' AND observed_at<? LIMIT 200)").bind(c.now - 14 * DAY), c.db.prepare('DELETE FROM memories WHERE id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY owner_id ORDER BY at DESC) AS rn FROM memories) WHERE rn>100 LIMIT 50)'), c.db.prepare('DELETE FROM conversations WHERE updated_at<?').bind(c.now - 30 * DAY)];
