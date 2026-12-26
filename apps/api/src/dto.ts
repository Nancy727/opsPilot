import { cadenceAt, DAY, floorDay, histogramPercentile, MINUTE, percentile, within, type Cadence } from '@opspilot/domain';
import type { Check, Deployment, Incident, KnowledgeDocument, Monitor } from '@opspilot/contracts';
import type { Ctx } from './env';
import { effective, type IncidentRow, type MonitorRow } from './monitoring';
import { cadence } from './quota';
import { all, iso, isoN, notFound, one } from './util';
export const qs = (n: number) => Array(n).fill('?').join(',');
export async function monitorRow(c: Ctx, owner: string, id: string) { const m = await one<MonitorRow>(c.db, 'SELECT * FROM monitors WHERE id=? AND owner_id=?', id, owner); if (!m) throw notFound(); return m; }
export async function monitorsDto(c: Ctx, owner: string, rows: MonitorRow[], periods?: Cadence[]): Promise<Monitor[]> {
  if (!rows.length) return [];
  const [p, deps, inc, mt] = await Promise.all([periods ?? cadence(c), all<{ source_id: string; target_id: string }>(c.db, 'SELECT source_id, target_id FROM dependencies WHERE owner_id=?', owner), all<{ id: string; monitor_id: string }>(c.db, "SELECT id, monitor_id FROM incidents WHERE owner_id=? AND lifecycle IN ('open','acknowledged','recovering')", owner), all<{ monitor_id: string; start: number; end: number }>(c.db, 'SELECT monitor_id, start_at AS start, end_at AS "end" FROM maintenance WHERE owner_id=? AND start_at<=? AND end_at>?', owner, c.now, c.now)]);
  return rows.map((m) => { const e = effective(m, c.now, within(c.now, mt.filter((x) => x.monitor_id === m.id)), p); return {
    id: m.id, name: m.name, environment: m.environment, url: m.url, host: m.host, expected: m.expected || ('2xx' as const), marker: m.marker, status: e.status, statusReason: e.why, lastCheckAt: isoN(m.last_check_at), lastResult: m.last_result, lastCode: m.last_code, lastLatencyMs: m.last_latency_ms, lastReason: m.last_reason,
    verification: !m.verified_until ? 'pending' as const : m.verified_until > c.now ? 'verified' as const : 'expired' as const, verifiedUntil: isoN(m.verified_until), paused: !!m.paused, latencyBudgetMs: m.latency_budget_ms, activeIncidentId: inc.find((i) => i.monitor_id === m.id)?.id ?? null, dependencies: deps.filter((d) => d.source_id === m.id).map((d) => d.target_id), version: m.version, createdAt: iso(m.created_at),
  }; });
}
export const monitorDto = async (c: Ctx, owner: string, id: string) => (await monitorsDto(c, owner, [await monitorRow(c, owner, id)]))[0]!;
export type IncRow = IncidentRow & { service: string; environment: Monitor['environment'] };
export const INC = 'SELECT i.*, m.name AS service, m.environment FROM incidents i JOIN monitors m ON m.id=i.monitor_id';
export async function incidentRow(c: Ctx, owner: string, id: string) { const i = await one<IncRow>(c.db, `${INC} WHERE i.id=? AND i.owner_id=?`, id, owner); if (!i) throw notFound(); return i; }
export const incidentDto = (i: IncRow): Incident => ({ id: i.id, monitorId: i.monitor_id, service: i.service, environment: i.environment, lifecycle: i.lifecycle, severity: i.severity, fingerprint: i.fingerprint, summary: i.summary, firstBadAt: iso(i.first_bad_at), detectedAt: iso(i.detected_at), acknowledgedAt: isoN(i.acknowledged_at), recoveredAt: isoN(i.recovered_at), confirmedAt: isoN(i.confirmed_at), durationMinutes: i.confirmed_at && i.recovered_at ? Math.round((i.recovered_at - i.first_bad_at) / MINUTE) : null, cause: i.cause, version: i.version });
export interface CheckRow { id: string; monitor_id: string; slot: number; kind: Check['kind']; result: 'ok' | 'fail' | 'unknown' | 'throttled'; code: number | null; latency_ms: number | null; threshold_ms: number | null; anomalous: number; reason: string }
export const checkDto = (k: CheckRow): Check => ({ id: k.id, at: iso(k.slot), kind: k.kind, result: k.result, code: k.code, latencyMs: k.latency_ms, reason: k.reason, threshold: k.threshold_ms, anomalous: !!k.anomalous });
export interface DocRow { id: string; owner_id: string; title: string; body: string; origin: KnowledgeDocument['origin']; signature: string | null; incident_id: string | null; monitor_id: string | null; verified: number; archived: number; version: number; created_at: number; updated_at: number }
export const docDto = (d: DocRow): KnowledgeDocument => ({ id: d.id, title: d.title, body: d.body, origin: d.origin, incidentId: d.incident_id, monitorId: d.monitor_id, verified: !!d.verified, archived: !!d.archived, version: d.version, createdAt: iso(d.created_at), updatedAt: iso(d.updated_at) });
export interface DepRow { id: string; monitor_id: string | null; repo: string; environment: string; branch: string | null; sha: string; state: string; url: string | null; observed_at: number }
export async function deploymentsDto(c: Ctx, owner: string, rows: DepRow[]): Promise<Deployment[]> {
  return Promise.all(rows.map(async (d) => {
    const base = { id: d.id, monitorId: d.monitor_id, repo: d.repo, environment: d.environment, branch: d.branch, sha: d.sha, state: d.state, url: d.url, at: iso(d.observed_at), before: [] as Check[], after: [] as Check[] };
    if (d.state !== 'success' || !d.monitor_id) return { ...base, evidence: d.state === 'success' ? 'sparse' as const : 'not_deployed' as const };
    const q = (cmp: string, dir: string, a: number, b: number) => all<CheckRow>(c.db, `SELECT * FROM checks WHERE monitor_id=? AND owner_id=? AND kind='scheduled' AND slot${cmp}? AND slot>=? AND slot<=? ORDER BY slot ${dir} LIMIT 3`, d.monitor_id, owner, d.observed_at, a, b);
    const [b, a, near] = await Promise.all([q('<', 'DESC', d.observed_at - 30 * MINUTE, d.observed_at), q('>=', 'ASC', d.observed_at, d.observed_at + 30 * MINUTE), one<{ n: number }>(c.db, "SELECT COUNT(*) AS n FROM deployments WHERE monitor_id=? AND state='success' AND id<>? AND observed_at BETWEEN ? AND ?", d.monitor_id, d.id, d.observed_at - 30 * MINUTE, d.observed_at + 30 * MINUTE)]);
    return { ...base, before: b.reverse().map(checkDto), after: a.map(checkDto), evidence: near!.n ? 'ambiguous' as const : b.length < 2 || a.length < 2 ? 'sparse' as const : 'sufficient' as const };
  }));
}
export interface Rollup { day: number; expected: number; known: number; ok: number; within_budget: number; streak_free: number; histogram: string; incident_minutes: number }
export const rollups = (c: Ctx, monitorId: string, from: number) => all<Rollup>(c.db, 'SELECT * FROM daily_rollups WHERE monitor_id=? AND day>=? ORDER BY day', monitorId, from);
export const dayDto = (r: Rollup, today?: number[]) => { const h = JSON.parse(r.histogram) as number[]; return { day: iso(r.day), expected: r.expected, known: r.known, ok: r.ok, availability: r.known ? r.ok / r.known : null, coverage: r.expected ? Math.min(1, r.known / r.expected) : null, p50Ms: today ? percentile(today, 50) : histogramPercentile(h, 50), p95Ms: today ? percentile(today, 95) : histogramPercentile(h, 95), incidentMinutes: r.incident_minutes }; };
export const intervalMs = (t: number, p: Cadence[]) => cadenceAt(t, p) * MINUTE;
export { DAY, floorDay };
