import { fillPending } from './embed';
import { availability, BUCKETS, DAY, expectedSlots, floorDay, floorMinute, histogram, HOUR, isDue, MINUTE, allows, guardLevel, type Cadence } from '@opspilot/domain';
import { reconcile } from './actions';
import { prune } from './connectors';
import type { Ctx, Deps, Env } from './env';
import { recordScheduled, type MonitorRow } from './monitoring';
import { dispatch } from './notify';
import { analysePending, explainPending, rememberIncidents } from './pipelines';
import { checkProof, probe } from './probe';
import { adjustCadence, bump, cadence, COST, usageRatio } from './quota';
import { reconcileReruns } from './reruns';
import { all, newId, one, run } from './util';

export const LEASE = 45_000;
async function pool<T>(items: T[], n: number, f: (t: T) => Promise<void>) { const q = [...items]; await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { for (let i = q.shift(); i !== undefined; i = q.shift()) await f(i); })); }
export async function claim(c: Ctx, monitorId: string, slot: number): Promise<string | null> {
  const lease = newId(), now = c.deps.now();
  const n = await run(c.db, "INSERT INTO probe_slots (monitor_id,slot,lease_token,lease_until,state) VALUES (?,?,?,?,'leased') ON CONFLICT (monitor_id,slot) DO UPDATE SET lease_token=excluded.lease_token, lease_until=excluded.lease_until WHERE state='leased' AND lease_until<?", monitorId, slot, lease, now + LEASE, now);
  return n ? lease : null;
}
export async function tick(env: Env, deps: Deps, scheduledTime: number) {
  const now = deps.now(), c: Ctx = { env, deps, db: env.DB, now }, slot = floorMinute(scheduledTime);
  const periods = await cadence(c), ratio = await usageRatio(c), g = guardLevel(ratio), ok = allows(g);
  const bucket = [...Array(BUCKETS).keys()].find((b) => isDue(slot, b, periods));
  let probes = 0, failures = 0;
  // A late invocation would mislabel a sample, so very old slots stay missing.
  if (bucket !== undefined && ok.probes && now - slot < 4 * MINUTE) {
    await run(c.db, 'INSERT INTO scheduler_health (bucket,started_at,last_slot) VALUES (?,?,?) ON CONFLICT (bucket) DO UPDATE SET started_at=excluded.started_at, last_slot=excluded.last_slot', bucket, now, slot);
    const due = await all<MonitorRow>(c.db, 'SELECT * FROM monitors WHERE bucket=? AND paused=0 AND activated_at<? AND verified_until>? AND (suspended_until IS NULL OR suspended_until<=?) ORDER BY id LIMIT 10', bucket, slot, now, now);
    await pool(due, 3, async (m) => {
      try { const lease = await claim(c, m.id, slot); if (!lease) return; probes++; await recordScheduled({ ...c, now: deps.now() }, m.id, slot, lease, await probe(deps, m), periods); }
      catch (e) { failures++; console.error(JSON.stringify({ event: 'probe_error', name: (e as Error).name })); }
    });
    await run(c.db, 'UPDATE scheduler_health SET completed_at=?, failure_count=failure_count+? WHERE bucket=?', deps.now(), failures, bucket);
  }
  const step = async (name: string, f: () => Promise<unknown>) => { try { await f(); } catch (e) { console.error(JSON.stringify({ event: 'scheduler_step_failed', step: name, name: (e as Error).name })); } };
  await step('dispatch', () => dispatch(c));
  await step('reconcile', () => reconcile(c));
  await step('reruns', () => reconcileReruns(c));
  if (ok.probes) await step('logs', () => analysePending(c));
  if (ok.ai) await step('explain', () => explainPending(c));
  await step('usage', () => c.db.batch([bump(c, 'writes', COST.tickWrites + probes * COST.checkWrites), bump(c, 'reads', COST.tickReads + probes * COST.checkReads), bump(c, 'requests', 1)]));
  const minute = Math.floor(slot / MINUTE) % 60;
  if (minute % 10 === 3) await step('cadence', () => adjustCadence(c, g));
  if (minute === 17) await step('reverify', () => reverify(c));
  if (minute % 10 === 4) await step('rollup', () => rollup(c, periods));
  if (minute % 10 === 6) await step('history', () => rememberIncidents(c));
  if (minute % 5 === 2 && ok.ai) await step('vectors', () => fillPending(c));
  if (minute === 41 && ok.probes) await step('prune', () => c.db.batch(prune(c)));
  if (minute % 10 === 8) await step('purge_accounts', () => purgeAccounts(c));
  if (minute === 29 && ok.probes) await step('retention', () => retention(c));
  return { bucket, probes, failures };
}
/** Weekly proof renewal starts a day before expiry. Failure leaves the target to expire and stop. */
export async function reverify(c: Ctx) {
  for (const m of await all<{ id: string; host: string; token_hash: string }>(c.db, 'SELECT m.id, m.host, (SELECT token_hash FROM challenges c WHERE c.monitor_id=m.id AND c.host=m.host AND c.accepted_at IS NOT NULL ORDER BY c.accepted_at DESC LIMIT 1) AS token_hash FROM monitors m WHERE m.verified_until>? AND m.verified_until<? AND m.paused=0 LIMIT 5', c.now, c.now + DAY))
    if (m.token_hash && (await checkProof(c.deps, m.host, m.token_hash)).ok) await run(c.db, 'UPDATE monitors SET verified_until=? WHERE id=? AND host=?', c.now + 7 * DAY, m.id, m.host);
}
export async function dayStats(c: Ctx, m: Pick<MonitorRow, 'id' | 'bucket' | 'activated_at' | 'latency_budget_ms'>, day: number, to: number, periods: Cadence[]) {
  const from = Math.max(day, (m.activated_at ?? to) + 1);
  const rows = await all<{ slot: number; result: string; latency_ms: number | null; streak_bad: number }>(c.db, "SELECT slot, result, latency_ms, streak_bad FROM checks WHERE monitor_id=? AND slot>=? AND slot<? AND kind='scheduled'", m.id, day, to);
  const excl = await exclusions(c, m.id, day, to), slots = new Set(m.bucket === null ? [] : expectedSlots(from, to, m.bucket, excl, periods));
  const kept = rows.filter((r) => slots.has(r.slot)), okRows = kept.filter((r) => r.result === 'ok'), known = kept.filter((r) => r.result === 'ok' || r.result === 'fail');
  const inc = await one<{ ms: number | null }>(c.db, 'SELECT SUM(MIN(COALESCE(recovered_at,?),?)-MAX(first_bad_at,?)) AS ms FROM incidents WHERE monitor_id=? AND first_bad_at<? AND COALESCE(recovered_at,?)>?', to, to, day, m.id, to, to, day);
  return { ...availability(okRows.length, known.length, slots.size), latencies: okRows.map((r) => r.latency_ms!), histogram: histogram(okRows.map((r) => r.latency_ms!)), withinBudget: okRows.filter((r) => r.latency_ms! <= m.latency_budget_ms).length, streakFree: known.filter((r) => !r.streak_bad).length, incidentMinutes: Math.max(0, Math.round((inc?.ms ?? 0) / MINUTE)) };
}
export async function exclusions(c: Ctx, monitorId: string, from: number, to: number) {
  return all<{ start: number; end: number | null }>(c.db, "SELECT start_at AS start, end_at AS \"end\" FROM monitor_windows WHERE monitor_id=? AND kind='paused' AND start_at<? AND (end_at IS NULL OR end_at>?) UNION ALL SELECT start_at, end_at FROM maintenance WHERE monitor_id=? AND start_at<? AND end_at>?", monitorId, to, from, monitorId, to, from);
}
/** Recomputes whole days from raw checks, so running it twice gives the same row. */
export async function rollup(c: Ctx, periods: Cadence[]) {
  const y = floorDay(c.now) - DAY;
  const todo = await all<MonitorRow & { day: number }>(c.db, 'WITH d(day) AS (VALUES (?),(?),(?)) SELECT m.*, d.day FROM monitors m JOIN d LEFT JOIN daily_rollups r ON r.monitor_id=m.id AND r.day=d.day WHERE m.activated_at IS NOT NULL AND m.activated_at<d.day+86400000 AND r.day IS NULL LIMIT 5', y, y - DAY, y - 2 * DAY);
  for (const m of todo) {
    const s = await dayStats(c, m, m.day, m.day + DAY, periods);
    await run(c.db, 'INSERT INTO daily_rollups (monitor_id,owner_id,day,expected,known,ok,within_budget,streak_free,histogram,incident_minutes) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (monitor_id,day) DO UPDATE SET expected=excluded.expected, known=excluded.known, ok=excluded.ok, within_budget=excluded.within_budget, streak_free=excluded.streak_free, histogram=excluded.histogram, incident_minutes=excluded.incident_minutes', m.id, m.owner_id, m.day, s.expected, s.known, s.ok, s.withinBudget, s.streakFree, JSON.stringify(s.histogram), s.incidentMinutes);
  }
  return todo.length;
}
export async function retention(c: Ctx) {
  const n = c.now, cut = (t: string, key: string, where: string, ...a: number[]) => c.db.prepare(`DELETE FROM ${t} WHERE ${key} IN (SELECT ${key} FROM ${t} WHERE ${where} LIMIT 500)`).bind(...a);
  await c.db.batch([
    // Raw checks leave only after their day has been rolled up.
    c.db.prepare("DELETE FROM checks WHERE id IN (SELECT k.id FROM checks k WHERE k.slot<? AND (k.kind<>'scheduled' OR EXISTS (SELECT 1 FROM daily_rollups r WHERE r.monitor_id=k.monitor_id AND r.day=k.slot-k.slot%86400000)) LIMIT 500)").bind(n - 7 * DAY),
    c.db.prepare('DELETE FROM probe_slots WHERE slot<?').bind(n - DAY),
    c.db.prepare('DELETE FROM daily_rollups WHERE day<?').bind(n - 90 * DAY), c.db.prepare('DELETE FROM deliveries WHERE received_at<?').bind(n - 7 * DAY),
    cut('incidents', 'id', "lifecycle='resolved' AND confirmed_at<?", n - 90 * DAY),
    c.db.prepare("DELETE FROM incidents WHERE id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY owner_id ORDER BY detected_at DESC) AS rn FROM incidents WHERE lifecycle='resolved') WHERE rn>50 LIMIT 100)"),
    cut('audit', 'id', 'at<?', n - 90 * DAY), cut('outbox', 'id', "state IN ('sent','failed','cancelled') AND updated_at<?", n - 90 * DAY),
    cut('deployments', 'id', 'observed_at<?', n - 90 * DAY), cut('workflow_runs', 'id', 'observed_at<?', n - 90 * DAY), cut('monitor_windows', 'id', 'end_at<?', n - 91 * DAY), cut('maintenance', 'id', 'end_at<?', n - 91 * DAY),
    c.db.prepare('DELETE FROM sessions WHERE expires_at<? OR revoked_at<?').bind(n, n - HOUR), c.db.prepare('DELETE FROM auth_flows WHERE expires_at<?').bind(n), c.db.prepare('DELETE FROM quotas WHERE expires_at<?').bind(n), c.db.prepare('DELETE FROM idempotency WHERE expires_at<?').bind(n),
    c.db.prepare('DELETE FROM challenges WHERE accepted_at IS NULL AND expires_at<?').bind(n), c.db.prepare("DELETE FROM channels WHERE state IN ('pairing','awaiting_confirmation') AND pairing_expires_at<?").bind(n),
    c.db.prepare('DELETE FROM cadence WHERE from_at>0 AND from_at<? AND from_at<(SELECT MAX(from_at) FROM cadence)').bind(n - 91 * DAY),
  ]);
}
/** Access ends at request time. This removes rows in small batches and is safe to repeat. */
export async function purgeAccounts(c: Ctx) {
  for (const u of await all<{ id: string }>(c.db, 'SELECT id FROM users WHERE deleted_at IS NOT NULL LIMIT 2')) {
    let left = false;
    for (const [t, k] of [['checks', 'id'], ['events', 'id'], ['chunks', 'id'], ['outbox', 'id'], ['deployments', 'id'], ['workflow_runs', 'id'], ['pipeline_runs', 'id'], ['alerts', 'id'], ['memories', 'id'], ['audit', 'id']] as const) if ((await run(c.db, `DELETE FROM ${t} WHERE ${k} IN (SELECT ${k} FROM ${t} WHERE owner_id=? LIMIT 300)`, u.id)) === 300) left = true;
    if (!left) await run(c.db, 'DELETE FROM users WHERE id=? AND deleted_at IS NOT NULL', u.id);
  }
}
