import { baseline, DAY, describeFingerprint, displayStatus, hasGap, initialState, isAnomalous, MINUTE, rebaseline, reduce, staleAfter, within, type Cadence, type DomainEvent, type Lifecycle, type MonitorState, type Severity, type Status } from '@opspilot/domain';
import { slowdown, usualForThisTime } from '@opspilot/domain/slowdown';
import type { Ctx } from './env';
import type { ProbeResult } from './probe';
import { all, conflict, hm, isGuard, newId, one } from './util';

export interface MonitorRow {
  id: string; owner_id: string; name: string; environment: 'production' | 'staging' | 'development'; url: string; host: string; expected: number; marker: string | null; latency_budget_ms: number; status: Status; bucket: number | null; activated_at: number | null; verified_until: number | null; paused: number;
  last_slot: number | null; fail_streak: number; ok_streak: number; anomaly_streak: number; candidate_first_bad: number | null; pending_summary: number; needs_rebaseline: number; last_check_at: number | null; last_result: 'ok' | 'fail' | 'unknown' | 'throttled' | null; last_code: number | null; last_latency_ms: number | null; last_reason: string | null; suspended_until: number | null; last_manual_at: number | null; version: number; created_at: number;
}
export interface IncidentRow { id: string; owner_id: string; monitor_id: string; lifecycle: Lifecycle; severity: Severity; fingerprint: string; summary: string; first_bad_at: number; detected_at: number; acknowledged_at: number | null; recovered_at: number | null; confirmed_at: number | null; cause: string | null; snapshot_version: number; review_required: number; version: number }
export const activeIncident = (c: Ctx, monitorId: string) => one<IncidentRow>(c.db, "SELECT * FROM incidents WHERE monitor_id=? AND lifecycle<>'resolved'", monitorId);
export const maintenanceFor = (c: Ctx, monitorId: string, from: number, to: number) => all<{ start: number; end: number }>(c.db, 'SELECT start_at AS start, end_at AS "end" FROM maintenance WHERE monitor_id=? AND start_at<? AND end_at>?', monitorId, to, from);
export const history = async (c: Ctx, monitorId: string, before: number) => (await all<{ l: number }>(c.db, "SELECT latency_ms AS l FROM checks WHERE monitor_id=? AND slot<? AND slot>=? AND kind='scheduled' AND result='ok' ORDER BY slot DESC LIMIT 60", monitorId, before, before - DAY)).map((r) => r.l).reverse();

const sameTimeYesterday = async (c: Ctx, monitorId: string, slot: number) => (await all<{ l: number }>(c.db, "SELECT latency_ms AS l FROM checks WHERE monitor_id=? AND slot BETWEEN ? AND ? AND kind='scheduled' AND result='ok' LIMIT 9", monitorId, slot - DAY - 15 * MINUTE, slot - DAY + 15 * MINUTE)).map((r) => r.l);
const toState = (m: MonitorRow, i: IncidentRow | null): MonitorState => ({ ...initialState(), status: m.status, failStreak: m.fail_streak, okStreak: m.ok_streak, anomalyStreak: m.anomaly_streak, lastSlot: m.last_slot, candidateFirstBad: m.candidate_first_bad, pendingSummary: !!m.pending_summary,
  incident: i && { severity: i.severity, lifecycle: i.lifecycle, acknowledgedAt: i.acknowledged_at, firstBadAt: i.first_bad_at, detectedAt: i.detected_at, recoveredAt: i.recovered_at } });

/** The version guard writes NULL into a NOT NULL column on mismatch, which aborts the whole D1 batch. */
export const guardedVersion = "version = CASE WHEN version = ? THEN version + 1 ELSE NULL END";
export const enqueue = (c: Ctx, owner: string, eventId: string, type: string, incidentId: string | null) => c.db.prepare("INSERT INTO outbox (id,owner_id,event_id,channel_id,event_type,incident_id,next_at,state,created_at,updated_at) SELECT lower(hex(randomblob(16))),owner_id,?,id,?,?,?,'pending',?,? FROM channels WHERE owner_id=? AND state='active'").bind(eventId, type, incidentId, c.now, c.now, c.now, owner);
export const insertEvent = (c: Ctx, owner: string, incidentId: string, type: string, actor: 'system' | 'owner' | 'github', text: string, at: number, id = newId()) => c.db.prepare('INSERT INTO events (id,owner_id,incident_id,type,actor,text,at) VALUES (?,?,?,?,?,?,?)').bind(id, owner, incidentId, type, actor, text, at);
export const insertEvidence = (c: Ctx, owner: string, incidentId: string, e: { id: string; kind: string; text: string; url?: string | null; at: number | null }, version: number) => c.db.prepare('INSERT INTO evidence (id,owner_id,incident_id,kind,safe_excerpt,url,at,snapshot_version,created_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT (incident_id,id) DO UPDATE SET safe_excerpt=excluded.safe_excerpt, snapshot_version=excluded.snapshot_version').bind(e.id, owner, incidentId, e.kind, e.text, e.url ?? null, e.at, version, c.now);

export type RecordOutcome = 'recorded' | 'stale' | 'duplicate';
/** Writes the check, slot, monitor state, incident, event, evidence and outbox rows in one atomic batch. */
export async function recordScheduled(c: Ctx, monitorId: string, slot: number, lease: string, p: ProbeResult, periods: Cadence[]): Promise<RecordOutcome> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const m = await one<MonitorRow>(c.db, 'SELECT * FROM monitors WHERE id=?', monitorId);
    if (!m || m.paused || (m.last_slot !== null && slot <= m.last_slot)) return 'stale';
    const inMaint = within(slot, await maintenanceFor(c, m.id, slot, slot + 1)), inc = await activeIncident(c, m.id);
    const past = p.result === 'ok' ? await history(c, m.id, slot) : [], base = baseline(past), over = p.result === 'ok' && !inMaint && isAnomalous(p.latencyMs!, base);
    // The trained model catches smaller lasting slowdowns than the threshold. Yesterday's checks are read only when it speaks up.
    const seen = p.result === 'ok' && !inMaint && !over ? slowdown(past, p.latencyMs!) : null, model = seen && !usualForThisTime(p.latencyMs!, await sameTimeYesterday(c, m.id, slot)) ? seen : null, anomalous = over || !!model;
    const checkId = newId(), before = toState(m, inc);
    const reason = model ? `HTTP ${p.code} in ${p.latencyMs} ms. The usual time is ${Math.round(model.median)} ms, and the slowdown model rates this ${Math.round(model.probability * 100)}% likely to be a slowdown.` : anomalous ? `HTTP ${p.code} in ${p.latencyMs} ms, above the ${Math.round(base.threshold)} ms threshold.` : p.reason;
    let next: MonitorState = { ...before, lastSlot: slot }, events: DomainEvent[] = [];
    if (!inMaint) {
      const r = reduce(m.needs_rebaseline ? rebaseline(before, true) : before, { slot, outcome: p.result, anomalous, gap: hasGap(m.last_slot, slot, periods), reason });
      if (!r.accepted) return 'stale';
      next = r.state; events = r.events;
    }
    const bad = !inMaint && (next.failStreak >= 2 || next.anomalyStreak >= 3 || !!next.incident);
    const st: D1PreparedStatement[] = [
      c.db.prepare("UPDATE probe_slots SET state = CASE WHEN state='leased' AND lease_token=? AND lease_until>=? THEN 'done' ELSE NULL END WHERE monitor_id=? AND slot=?").bind(lease, c.deps.now(), m.id, slot),
      c.db.prepare(`UPDATE monitors SET ${guardedVersion}, status=?, fail_streak=?, ok_streak=?, anomaly_streak=?, last_slot=?, candidate_first_bad=?, pending_summary=?, needs_rebaseline=?, last_check_at=?, last_result=?, last_code=?, last_latency_ms=?, last_reason=?, suspended_until=? WHERE id=?`).bind(m.version, next.status, next.failStreak, next.okStreak, next.anomalyStreak, slot, next.candidateFirstBad, next.pendingSummary ? 1 : 0, inMaint ? 1 : 0, slot, p.result, p.code, p.latencyMs, reason, p.retryAfterMs ? c.now + p.retryAfterMs : null, m.id),
      c.db.prepare('INSERT INTO checks (id,owner_id,monitor_id,slot,kind,result,code,latency_ms,threshold_ms,anomalous,streak_bad,reason) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(checkId, m.owner_id, m.id, slot, inMaint ? 'maintenance' : 'scheduled', p.result, p.code, p.latencyMs, p.result === 'ok' ? Math.round(base.threshold) : null, anomalous ? 1 : 0, bad ? 1 : 0, reason),
    ];
    let incidentId = inc?.id ?? null, snap = inc?.snapshot_version ?? 1;
    for (const e of events) {
      const eventId = newId();
      if (e.type === 'opened') {
        incidentId = newId(); const fp = e.severity === 'warning' ? 'latency' : p.fingerprint;
        st.push(c.db.prepare("INSERT INTO incidents (id,owner_id,monitor_id,lifecycle,severity,fingerprint,summary,first_bad_at,detected_at,created_at,updated_at) VALUES (?,?,?,'open',?,?,?,?,?,?,?)").bind(incidentId, m.owner_id, m.id, e.severity, fp, describeFingerprint(fp), next.incident!.firstBadAt, slot, c.now, c.now));
      } else if (e.type === 'escalated') {
        snap++; st.push(c.db.prepare("UPDATE incidents SET severity='critical', fingerprint=?, summary=?, snapshot_version=?, version=version+1, updated_at=? WHERE id=?").bind(p.fingerprint, describeFingerprint(p.fingerprint), snap, c.now, incidentId));
      } else if (e.type === 'resolved') st.push(c.db.prepare("UPDATE incidents SET lifecycle='resolved', confirmed_at=?, version=version+1, updated_at=? WHERE id=?").bind(slot, c.now, incidentId),
        c.db.prepare("UPDATE actions SET state='cancelled', version=version+1, updated_at=? WHERE incident_id=? AND state='proposed'").bind(c.now, incidentId));
      else if (e.type === 'recovering' || e.type === 'relapsed') st.push(c.db.prepare('UPDATE incidents SET lifecycle=?, recovered_at=?, version=version+1, updated_at=? WHERE id=?').bind(next.incident!.lifecycle, next.incident!.recoveredAt, c.now, incidentId));
      st.push(insertEvent(c, m.owner_id, incidentId!, e.type, 'system', e.detail, e.at, eventId));
      if (e.type === 'opened' || e.type === 'escalated') st.push(...(await snapshot(c, m, incidentId!, snap, { id: checkId, slot, reason }, next.incident!.firstBadAt, base.threshold, over)));
      if (e.notify) st.push(enqueue(c, m.owner_id, eventId, e.type, incidentId));
    }
    // A gap during recovery restarts confirmation, so the first healthy time moves with it.
    if (!events.length && inc && next.incident && next.incident.recoveredAt !== inc.recovered_at) st.push(c.db.prepare('UPDATE incidents SET recovered_at=?, updated_at=? WHERE id=?').bind(next.incident.recoveredAt, c.now, inc.id));
    try { await c.db.batch(st); return 'recorded'; }
    catch (e) {
      if (!isGuard(e)) throw e;
      const s = await one<{ state: string; lease_token: string }>(c.db, 'SELECT state, lease_token FROM probe_slots WHERE monitor_id=? AND slot=?', monitorId, slot);
      if (!s || s.state === 'done' || s.lease_token !== lease) return 'duplicate';
    }
  }
  return 'stale';
}
async function snapshot(c: Ctx, m: MonitorRow, incidentId: string, version: number, cur: { id: string; slot: number; reason: string }, firstBad: number, threshold: number, latency: boolean) {
  const prior = await all<{ id: string; slot: number; reason: string }>(c.db, "SELECT id, slot, reason FROM checks WHERE monitor_id=? AND slot>=? AND slot<? AND kind='scheduled' ORDER BY slot DESC LIMIT 3", m.id, firstBad, cur.slot);
  const dep = await all<{ id: string; sha: string; branch: string | null; environment: string; url: string | null; observed_at: number }>(c.db, "SELECT id, sha, branch, environment, url, observed_at FROM deployments WHERE monitor_id=? AND state='success' AND observed_at>=? AND observed_at<=? ORDER BY observed_at DESC LIMIT 3", m.id, firstBad - 30 * MINUTE, c.now);
  const items = [...prior.reverse(), cur].map((k) => ({ id: `check-${k.id}`, kind: 'check', text: `The scheduled check at ${hm(k.slot)} reported: ${k.reason}`, at: k.slot, url: null as string | null }));
  if (latency) items.push({ id: `threshold-${cur.id}`, kind: 'threshold', text: `The latency threshold was ${Math.round(threshold)} ms.`, at: cur.slot, url: null });
  for (const d of dep) items.push({ id: `deploy-${d.id}`, kind: 'deployment', text: `Commit ${d.sha.slice(0, 7)} was deployed to ${d.environment} at ${hm(d.observed_at)}.`, at: d.observed_at, url: d.url });
  return items.map((i) => insertEvidence(c, m.owner_id, incidentId, i, version));
}
/** Initial and manual probes update the last observation but never uptime, streaks or incidents. */
export async function recordUnscheduled(c: Ctx, m: MonitorRow, kind: 'manual' | 'initial', p: ProbeResult) {
  const id = newId(), at = c.now;
  const status: Status = m.status !== 'unknown' || kind === 'manual' ? m.status : p.result === 'ok' ? 'healthy' : p.result === 'fail' ? 'suspect' : 'unknown';
  const r = await c.db.batch([
    c.db.prepare('UPDATE monitors SET version=version+1, status=?, last_check_at=?, last_result=?, last_code=?, last_latency_ms=?, last_reason=? WHERE id=?').bind(status, at, p.result, p.code, p.latencyMs, p.reason, m.id),
    c.db.prepare('INSERT INTO checks (id,owner_id,monitor_id,slot,kind,result,code,latency_ms,reason) VALUES (?,?,?,?,?,?,?,?,?)').bind(id, m.owner_id, m.id, at, kind, p.result, p.code, p.latencyMs, p.reason),
  ]);
  if (!r[0]!.meta.changes) throw conflict();
  return id;
}
export const effective = (m: MonitorRow, now: number, inMaintenance: boolean, periods: Cadence[]) => displayStatus({ status: m.status, lastCheckAt: m.last_check_at, paused: !!m.paused, inMaintenance, verifiedUntil: m.verified_until, now, staleMs: staleAfter(now, periods) });
