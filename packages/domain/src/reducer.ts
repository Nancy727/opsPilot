/**
 * Pure incident reducer. It consumes scheduled observations in slot order and returns the next
 * monitor state plus events. It performs no I/O and holds no authority over the database.
 */
export type Status = 'unknown' | 'healthy' | 'suspect' | 'degraded' | 'down' | 'recovering';
export type DisplayStatus = Status | 'paused' | 'maintenance';
export type Severity = 'critical' | 'warning';
export type Lifecycle = 'open' | 'acknowledged' | 'recovering' | 'resolved';
export type Outcome = 'ok' | 'fail' | 'unknown' | 'throttled';

export interface ActiveIncident { severity: Severity; lifecycle: Lifecycle; acknowledgedAt: number | null; firstBadAt: number; detectedAt: number; recoveredAt: number | null }
export interface MonitorState {
  status: Status; failStreak: number; okStreak: number; anomalyStreak: number;
  lastSlot: number | null; candidateFirstBad: number | null; pendingSummary: boolean; incident: ActiveIncident | null;
}
export interface Observation { slot: number; outcome: Outcome; anomalous: boolean; gap: boolean; reason: string }
export type EventType = 'opened' | 'escalated' | 'recovering' | 'relapsed' | 'resolved' | 'still_affected';
export interface DomainEvent { type: EventType; at: number; severity: Severity; notify: boolean; detail: string }

export const initialState = (): MonitorState => ({ status: 'unknown', failStreak: 0, okStreak: 0, anomalyStreak: 0, lastSlot: null, candidateFirstBad: null, pendingSummary: false, incident: null });
/** Used after a pause, a maintenance window or expired proof. Unresolved incidents survive. */
export const rebaseline = (s: MonitorState, summary = false): MonitorState => ({ ...s, failStreak: 0, okStreak: 0, anomalyStreak: 0, candidateFirstBad: null, pendingSummary: s.pendingSummary || (summary && !!s.incident) });

export function reduce(prev: MonitorState, o: Observation): { state: MonitorState; events: DomainEvent[]; accepted: boolean } {
  if (prev.lastSlot !== null && o.slot <= prev.lastSlot) return { state: prev, events: [], accepted: false };
  const s: MonitorState = { ...(o.gap ? rebaseline(prev) : prev), lastSlot: o.slot, incident: prev.incident ? { ...prev.incident } : null };
  const events: DomainEvent[] = [];
  const emit = (type: EventType, detail: string, notify = false) => events.push({ type, at: o.slot, severity: s.incident!.severity, notify, detail });
  const lifecycleWhenBad = (): Lifecycle => (s.incident!.acknowledgedAt ? 'acknowledged' : 'open');
  const relapse = () => {
    if (s.incident?.lifecycle === 'recovering') { s.incident.lifecycle = lifecycleWhenBad(); s.incident.recoveredAt = null; emit('relapsed', 'Checks became unhealthy again before recovery was confirmed.'); }
  };
  const summary = () => { if (s.pendingSummary) { s.pendingSummary = false; emit('still_affected', 'Still affected after maintenance ended.', true); } };

  if (o.outcome === 'unknown' || o.outcome === 'throttled') {
    s.failStreak = s.okStreak = s.anomalyStreak = 0; s.candidateFirstBad = null; s.status = 'unknown';
    return { state: s, events, accepted: true };
  }
  if (o.outcome === 'fail') {
    s.failStreak++; s.okStreak = 0; s.anomalyStreak = 0;
    if (s.failStreak === 1) s.candidateFirstBad = o.slot;
    relapse();
    if (s.failStreak >= 2) {
      s.status = 'down';
      if (!s.incident) {
        s.incident = { severity: 'critical', lifecycle: 'open', acknowledgedAt: null, firstBadAt: s.candidateFirstBad!, detectedAt: o.slot, recoveredAt: null };
        s.pendingSummary = false;
        emit('opened', o.reason, true);
      } else if (s.incident.severity === 'warning') { s.incident.severity = 'critical'; s.pendingSummary = false; emit('escalated', o.reason, true); }
      else summary();
    } else s.status = s.incident?.severity === 'critical' ? 'down' : 'suspect';
    return { state: s, events, accepted: true };
  }
  s.failStreak = 0;
  if (o.anomalous) {
    s.anomalyStreak++; s.okStreak = 0;
    if (s.anomalyStreak === 1) s.candidateFirstBad = o.slot;
    relapse();
    if (s.anomalyStreak >= 3) {
      s.status = 'degraded';
      if (!s.incident) {
        s.incident = { severity: 'warning', lifecycle: 'open', acknowledgedAt: null, firstBadAt: s.candidateFirstBad!, detectedAt: o.slot, recoveredAt: null };
        emit('opened', o.reason, true);
      } else summary();
    } else s.status = s.incident ? 'degraded' : 'healthy';
    return { state: s, events, accepted: true };
  }
  s.anomalyStreak = 0; s.okStreak++; s.candidateFirstBad = null;
  if (!s.incident) { s.status = 'healthy'; s.pendingSummary = false; return { state: s, events, accepted: true }; }
  if (s.okStreak === 1) {
    s.status = 'recovering'; s.incident.recoveredAt = o.slot;
    if (s.incident.lifecycle !== 'recovering') { s.incident.lifecycle = 'recovering'; emit('recovering', 'First healthy scheduled check. One more is needed to confirm recovery.'); }
  } else {
    s.incident.lifecycle = 'resolved'; s.pendingSummary = false;
    emit('resolved', 'Two consecutive healthy scheduled checks confirmed recovery.', true);
    s.status = 'healthy'; s.incident = null;
  }
  return { state: s, events, accepted: true };
}

export interface DisplayInput { status: Status; lastCheckAt: number | null; paused: boolean; inMaintenance: boolean; verifiedUntil: number | null; now: number; staleMs: number }
/** Unknown is derived from time at read, so a stopped scheduler can never leave a green card behind. */
export function displayStatus(i: DisplayInput): { status: DisplayStatus; why: string } {
  if (i.paused) return { status: 'paused', why: 'Monitoring is paused by the owner.' };
  if (!i.verifiedUntil || i.verifiedUntil <= i.now) return { status: 'unknown', why: 'Ownership proof is missing or expired. Verify this service again.' };
  if (i.inMaintenance) return { status: 'maintenance', why: 'A scheduled maintenance window is active.' };
  if (!i.lastCheckAt) return { status: 'unknown', why: 'No checks have been recorded yet.' };
  if (i.now - i.lastCheckAt > i.staleMs) return { status: 'unknown', why: `The last check is older than ${Math.round(i.staleMs / 60000)} minutes.` };
  const why: Record<Status, string> = {
    unknown: 'The latest probe could not be classified.', healthy: 'The latest scheduled check met expectations.',
    suspect: 'One check failed. A second consecutive failure will open an incident.', degraded: 'Responses are slower than this service’s threshold.',
    down: 'Consecutive checks from this probe location failed.', recovering: 'One healthy check since the incident. One more confirms recovery.',
  };
  return { status: i.status, why: why[i.status] };
}
