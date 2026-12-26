import { availability, baseline, COMPUTATION_VERSION, DAY, ewma, expectedSlots, floorDay, healthScore, histogramPercentile, HOUR, LIMITS, mergeHistograms, MINUTE, percentile, PROOF_PATH, validateHealthUrl, allows } from '@opspilot/domain';
import type { Check } from '@opspilot/contracts';
import { aiReady, monitorCap, suffixes } from './env';
import { handlers, paged, type H } from './router';
import { checkDto, dayDto, deploymentsDto, docDto, INC, incidentDto, monitorDto, monitorRow, monitorsDto, rollups, type CheckRow, type DepRow, type DocRow, type IncRow } from './dto';
import { history, recordUnscheduled, type MonitorRow } from './monitoring';
import { checkProof, probe } from './probe';
import { cadence, consume, level, requireAllowed, usageRatio, used } from './quota';
import { dayStats, exclusions } from './scheduler';
import { all, audit, conflict, HttpError, iso, isoN, newId, notFound, one, paginate, random, readCursor, run, sha256 } from './util';

function checkUrl(c: H, raw: string) {
  const v = validateHealthUrl(raw, suffixes(c.env));
  if (!v.ok) throw new HttpError(422, 'unsupported_target', v.message, { fieldErrors: { url: v.message } });
  return v;
}
const blocked = async (c: H, host: string) => { if (await one(c.db, 'SELECT host FROM target_blocks WHERE host=?', host)) throw new HttpError(403, 'forbidden', `This host is blocked from monitoring.${c.env.ABUSE_CONTACT ? ` Contact ${c.env.ABUSE_CONTACT}.` : ''}`); };
async function issue(c: H, id: string, host: string) {
  const token = random(16), expires = c.now + DAY;
  await run(c.db, 'INSERT INTO challenges (id,owner_id,monitor_id,token_hash,host,expires_at,created_at) VALUES (?,?,?,?,?,?,?)', newId(), c.owner, id, await sha256(token), host, expires, c.now);
  return { token, path: PROOF_PATH, url: `https://${host}${PROOF_PATH}`, expiresAt: iso(expires) };
}
const RANGE = { '1h': HOUR, '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY, '90d': 90 * DAY } as const;

export const monitorHandlers = handlers({
  'GET /overview': async (c) => {
    const p = await cadence(c), rows = await all<MonitorRow>(c.db, 'SELECT * FROM monitors WHERE owner_id=? ORDER BY created_at, id', c.owner), monitors = await monitorsDto(c, c.owner, rows, p);
    const [inc, dep, fixes, h, sparks] = await Promise.all([
      all<IncRow>(c.db, `${INC} WHERE i.owner_id=? ORDER BY (i.lifecycle='resolved'), i.detected_at DESC LIMIT 6`, c.owner),
      all<DepRow>(c.db, "SELECT d.*, r.full_name AS repo FROM deployments d JOIN repositories r ON r.id=d.repo_ref WHERE d.owner_id=? AND d.state<>'pushed' ORDER BY d.observed_at DESC LIMIT 3", c.owner),
      all<DocRow>(c.db, 'SELECT * FROM documents WHERE owner_id=? AND archived=0 AND verified=1 ORDER BY updated_at DESC LIMIT 3', c.owner),
      one<{ t: number | null }>(c.db, 'SELECT MAX(completed_at) AS t FROM scheduler_health'),
      Promise.all(rows.map((m) => all<{ l: number | null; r: string }>(c.db, "SELECT latency_ms AS l, result AS r FROM checks WHERE monitor_id=? AND kind='scheduled' AND slot>=? ORDER BY slot DESC LIMIT 24", m.id, c.now - 6 * HOUR))),
    ]);
    const counts = { healthy: 0, degraded: 0, down: 0, unknown: 0, other: 0 };
    for (const m of monitors) counts[m.status === 'healthy' ? 'healthy' : m.status === 'degraded' || m.status === 'suspect' || m.status === 'recovering' ? 'degraded' : m.status === 'down' ? 'down' : m.status === 'unknown' ? 'unknown' : 'other']++;
    return { counts, monitors, sparklines: Object.fromEntries(rows.map((m, i) => [m.id, sparks[i]!.map((x) => (x.r === 'ok' ? x.l : null)).reverse()])), incidents: inc.map(incidentDto), deployments: await deploymentsDto(c, c.owner, dep), fixes: fixes.map(docDto), scheduler: { lastCompletedAt: isoN(h?.t), stale: !h?.t || c.now - h.t > 7 * MINUTE } };
  },
  'GET /usage': async (c) => {
    const [ratio, lv, p, mine, beta, ai, ver, docs] = await Promise.all([usageRatio(c), level(c), cadence(c), one<{ n: number }>(c.db, 'SELECT COUNT(*) AS n FROM monitors WHERE owner_id=?', c.owner), one<{ n: number }>(c.db, 'SELECT COUNT(*) AS n FROM monitors WHERE bucket IS NOT NULL'), used(c, 'ai', c.owner, DAY), used(c, 'verify', c.owner, HOUR), one<{ n: number }>(c.db, 'SELECT COUNT(*) AS n FROM documents WHERE owner_id=?', c.owner)]);
    return { level: lv, ratio: Math.round(ratio * 1000) / 1000, cadenceMinutes: p.filter((x) => x.from <= c.now).at(-1)!.minutes, monitors: { used: mine!.n, limit: LIMITS.monitorsPerOwner, betaUsed: beta!.n, betaLimit: monitorCap(c.env) }, ai: { enabled: aiReady(c.env) && allows(lv).ai, usedToday: ai, limit: LIMITS.aiPerDay }, verification: { usedThisHour: ver, limit: LIMITS.verifyPerHour }, documents: { used: docs!.n, limit: 20 }, resetsAt: iso(floorDay(c.now) + DAY) };
  },
  'GET /monitors': async (c) => {
    const [t, id] = readCursor(c.query.cursor), s = `%${(c.query.search ?? '').replace(/[%_\\]/g, '\\$&')}%`;
    const p = paginate(await all<MonitorRow>(c.db, "SELECT * FROM monitors WHERE owner_id=? AND (created_at<? OR (created_at=? AND id<?)) AND (name LIKE ? ESCAPE '\\' OR host LIKE ? ESCAPE '\\') ORDER BY created_at DESC, id DESC LIMIT ?", c.owner, t, t, id, s, s, c.query.limit + 1), c.query.limit, (m) => [m.created_at, m.id]);
    return paged(await monitorsDto(c, c.owner, p.items), p.next);
  },
  'POST /monitors': async (c) => {
    const v = checkUrl(c, c.body.url); await requireAllowed(c, 'admissions'); await blocked(c, v.host);
    const id = newId();
    const n = await run(c.db, 'INSERT INTO monitors (id,owner_id,name,environment,url,host,expected,marker,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM monitors WHERE owner_id=?) < ?', id, c.owner, c.body.name, c.body.environment, v.url, v.host, c.body.expected === '2xx' ? 0 : c.body.expected, c.body.marker, c.now, c.now, c.owner, LIMITS.monitorsPerOwner);
    if (!n) throw new HttpError(429, 'quota_exceeded', `This beta allows ${LIMITS.monitorsPerOwner} monitors per workspace. Delete one to add another.`);
    return { challenge: await issue(c, id, v.host), monitor: await monitorDto(c, c.owner, id) };
  },
  'GET /monitors/:id': (c) => monitorDto(c, c.owner, c.params.id),
  'PATCH /monitors/:id': async (c) => {
    const m = await monitorRow(c, c.owner, c.params.id), b = c.body, v = b.url === undefined ? { url: m.url, host: m.host } : checkUrl(c, b.url); await blocked(c, v.host);
    const moved = v.host !== m.host, reset = moved || v.url !== m.url || b.expected !== undefined || b.marker !== undefined;
    if (!(await run(c.db, `UPDATE monitors SET name=?, environment=?, url=?, host=?, expected=?, marker=?, latency_budget_ms=?, verified_until=?, needs_rebaseline=?, version=version+1, updated_at=? WHERE id=? AND owner_id=? AND version=?`, b.name ?? m.name, b.environment ?? m.environment, v.url, v.host, b.expected === undefined ? m.expected : b.expected === '2xx' ? 0 : b.expected, b.marker === undefined ? m.marker : b.marker, b.latencyBudgetMs ?? m.latency_budget_ms, moved ? null : m.verified_until, reset ? 1 : m.needs_rebaseline, c.now, m.id, c.owner, b.version))) throw conflict();
    return monitorDto(c, c.owner, m.id);
  },
  'DELETE /monitors/:id': async (c) => { if (!(await run(c.db, 'DELETE FROM monitors WHERE id=? AND owner_id=?', c.params.id, c.owner))) throw notFound(); return null; },
  'POST /monitors/:id/challenge': async (c) => { const m = await monitorRow(c, c.owner, c.params.id); await consume(c, 'challenge', c.owner, HOUR, 10, 'Too many new challenges this hour.'); return issue(c, m.id, m.host); },
  'POST /monitors/:id/verify': async (c) => {
    const m = await monitorRow(c, c.owner, c.params.id); await blocked(c, m.host);
    if (m.bucket === null) await requireAllowed(c, 'admissions');
    // Accepted challenges stay valid as weekly proof. Unaccepted ones last 24 hours.
    const ch = await all<{ id: string; token_hash: string }>(c.db, 'SELECT id, token_hash FROM challenges WHERE monitor_id=? AND owner_id=? AND host=? AND (expires_at>? OR accepted_at IS NOT NULL) ORDER BY created_at DESC LIMIT 1', m.id, c.owner, m.host, c.now);
    if (!ch[0]) throw new HttpError(422, 'verification_failed', 'This challenge has expired. Create a new token and replace the proof file.');
    await consume(c, 'verify', c.owner, HOUR, LIMITS.verifyPerHour, 'You have used this hour’s five verification attempts.'); await consume(c, 'verify_host', m.host, HOUR, 10, 'This host has had too many verification attempts this hour.');
    const proof = await checkProof(c.deps, m.host, ch[0].token_hash);
    if (!proof.ok) throw new HttpError(422, 'verification_failed', proof.message);
    if (m.bucket === null && !(await run(c.db, 'UPDATE monitors SET bucket=(SELECT b.n FROM (SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4) b LEFT JOIN monitors x ON x.bucket=b.n GROUP BY b.n ORDER BY COUNT(x.id), b.n LIMIT 1) WHERE id=? AND bucket IS NULL AND (SELECT COUNT(*) FROM monitors WHERE bucket IS NOT NULL) < ?', m.id, monitorCap(c.env)))) throw new HttpError(429, 'capacity_full', 'The beta is full right now. Your setup is saved, so you can verify again when a place opens.');
    if (!(await run(c.db, 'UPDATE monitors SET verified_until=?, activated_at=COALESCE(activated_at,?), needs_rebaseline=1, version=version+1, updated_at=? WHERE id=? AND owner_id=? AND host=?', c.now + 7 * DAY, c.now, c.now, m.id, c.owner, m.host))) throw conflict();
    await c.db.batch([c.db.prepare('UPDATE challenges SET accepted_at=? WHERE id=?').bind(c.now, ch[0].id), audit(c.db, c.owner, c.owner, 'monitor.verify', m.id, 'ok', c.now)]);
    if (!m.paused) await recordUnscheduled({ ...c, now: c.deps.now() }, await monitorRow(c, c.owner, m.id), 'initial', await probe(c.deps, m));
    return monitorDto({ ...c, now: c.deps.now() }, c.owner, m.id);
  },
  'POST /monitors/:id/recheck': async (c) => {
    const m = await monitorRow(c, c.owner, c.params.id);
    if (!m.verified_until || m.verified_until <= c.now) throw new HttpError(422, 'verification_failed', 'Verify this service before running a check.');
    if (m.paused) throw conflict('Resume this monitor before running a check.');
    if (m.suspended_until && m.suspended_until > c.now) throw new HttpError(429, 'quota_exceeded', 'The service asked for fewer requests.', { retryAfterSeconds: Math.ceil((m.suspended_until - c.now) / 1000) });
    await requireAllowed(c, 'manualProbe');
    if (!(await run(c.db, 'UPDATE monitors SET last_manual_at=? WHERE id=? AND (last_manual_at IS NULL OR last_manual_at<=?)', c.now, m.id, c.now - MINUTE))) throw new HttpError(429, 'quota_exceeded', 'One manual check per minute is allowed.', { retryAfterSeconds: Math.max(1, Math.ceil(((m.last_manual_at ?? c.now) + MINUTE - c.now) / 1000)) });
    const id = await recordUnscheduled({ ...c, now: c.deps.now() }, m, 'manual', await probe(c.deps, m));
    return checkDto((await one<CheckRow>(c.db, 'SELECT * FROM checks WHERE id=?', id))!);
  },
  'POST /monitors/:id/pause': async (c) => {
    const m = await monitorRow(c, c.owner, c.params.id);
    if (await run(c.db, 'UPDATE monitors SET paused=1, needs_rebaseline=1, version=version+1, updated_at=? WHERE id=? AND paused=0', c.now, m.id)) await run(c.db, "INSERT INTO monitor_windows (id,owner_id,monitor_id,kind,start_at) VALUES (?,?,?,'paused',?)", newId(), c.owner, m.id, c.now);
    return monitorDto(c, c.owner, m.id);
  },
  'POST /monitors/:id/resume': async (c) => {
    const m = await monitorRow(c, c.owner, c.params.id);
    if (!m.verified_until || m.verified_until <= c.now) throw new HttpError(422, 'verification_failed', 'Ownership proof expired. Verify this service before resuming.');
    if (await run(c.db, 'UPDATE monitors SET paused=0, version=version+1, updated_at=? WHERE id=? AND paused=1', c.now, m.id)) await run(c.db, "UPDATE monitor_windows SET end_at=? WHERE monitor_id=? AND kind='paused' AND end_at IS NULL", c.now, m.id);
    return monitorDto(c, c.owner, m.id);
  },
  'PUT /monitors/:id/dependencies': async (c) => {
    const m = await monitorRow(c, c.owner, c.params.id), ids = [...new Set(c.body.targetIds)];
    if (ids.includes(m.id)) throw new HttpError(400, 'bad_request', 'A service cannot depend on itself.');
    for (const t of ids) await monitorRow(c, c.owner, t);
    await c.db.batch([c.db.prepare('DELETE FROM dependencies WHERE source_id=? AND owner_id=?').bind(m.id, c.owner), ...ids.map((t) => c.db.prepare('INSERT INTO dependencies (id,owner_id,source_id,target_id,created_at) VALUES (?,?,?,?,?)').bind(newId(), c.owner, m.id, t, c.now)), c.db.prepare('UPDATE monitors SET version=version+1 WHERE id=?').bind(m.id)]);
    return monitorDto(c, c.owner, m.id);
  },
  'GET /monitors/:id/checks': async (c) => {
    const m = await monitorRow(c, c.owner, c.params.id), from = c.now - Math.min(RANGE[c.query.range], 7 * DAY), [t, cid] = readCursor(c.query.cursor);
    const rows = await all<CheckRow>(c.db, 'SELECT * FROM checks WHERE monitor_id=? AND slot>=? AND (slot<? OR (slot=? AND id<?)) ORDER BY slot DESC, id DESC LIMIT ?', m.id, from, t, t, cid, c.query.limit + 1);
    const seen = new Set(rows.filter((r) => r.kind === 'scheduled').map((r) => r.slot)), oldest = rows.length > c.query.limit ? rows.at(-1)!.slot : from;
    const missing: Check[] = m.bucket === null ? [] : expectedSlots(Math.max(oldest, (m.activated_at ?? c.now) + 1), Math.min(t, c.now - MINUTE), m.bucket, await exclusions(c, m.id, oldest, c.now), await cadence(c)).filter((s) => !seen.has(s)).map((s) => ({ id: `missing-${s}`, at: iso(s), kind: 'scheduled', result: 'missing', code: null, latencyMs: null, reason: 'No check was recorded for this slot.', threshold: null, anomalous: false }));
    const merged = [...rows.map(checkDto), ...missing].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : -1));
    const pg = paginate(merged, c.query.limit, (r) => [Date.parse(r.at), r.id.startsWith('missing-') ? '' : r.id]); return paged(pg.items, pg.next);
  },
  'GET /monitors/:id/series': async (c) => {
    const m = await monitorRow(c, c.owner, c.params.id), p = await cadence(c), range = c.query.range, to = c.now, from = to - RANGE[range], daily = range === '30d' || range === '90d', today = floorDay(to);
    const [roll, hist, marks] = await Promise.all([rollups(c, m.id, daily ? floorDay(from) : today - 7 * DAY), history(c, m.id, to), all<{ observed_at: number; sha: string }>(c.db, "SELECT observed_at, sha FROM deployments WHERE monitor_id=? AND state='success' AND observed_at>=? ORDER BY observed_at DESC LIMIT 50", m.id, from)]);
    const raw = daily ? [] : await all<CheckRow>(c.db, "SELECT * FROM checks WHERE monitor_id=? AND slot>=? AND kind='scheduled' ORDER BY slot", m.id, from);
    const slots = daily || m.bucket === null ? [] : expectedSlots(Math.max(from, (m.activated_at ?? to) + 1), to - MINUTE, m.bucket, await exclusions(c, m.id, from, to), p), by = new Map(raw.map((r) => [r.slot, r]));
    const td = await dayStats(c, m, today, to - MINUTE, p);
    const todayRow = { day: today, expected: td.expected, known: td.known, ok: td.ok, within_budget: td.withinBudget, streak_free: td.streakFree, histogram: JSON.stringify(td.histogram), incident_minutes: td.incidentMinutes };
    const past = roll.filter((r) => r.day < today), days = daily && m.activated_at ? [...past.map((r) => dayDto(r)), dayDto(todayRow, td.latencies)] : [];
    const kept = slots.map((s) => ({ s, r: by.get(s) })), ok = kept.filter((k) => k.r?.result === 'ok').map((k) => k.r!.latency_ms!), smooth = ewma(ok); let i = 0;
    const points = kept.map(({ s, r }) => ({ at: iso(s), result: r?.result ?? ('missing' as const), latencyMs: r?.latency_ms ?? null, ewmaMs: r?.result === 'ok' ? Math.round(smooth[i++]!) : null, thresholdMs: r?.threshold_ms ?? null }));
    const inRange = [...past.filter((r) => r.day >= floorDay(from)), todayRow], sum = (rs: typeof inRange, k: 'expected' | 'known' | 'ok' | 'within_budget' | 'streak_free') => rs.reduce((a, r) => a + r[k], 0);
    const h = mergeHistograms(inRange.map((r) => JSON.parse(r.histogram) as number[]));
    const week = [...past.filter((r) => r.day > today - 7 * DAY), todayRow], wa = availability(sum(week, 'ok'), sum(week, 'known'), sum(week, 'expected'));
    const [dp, rec] = await Promise.all([one<{ n: number; ok: number | null }>(c.db, "SELECT COUNT(*) AS n, SUM(state='success') AS ok FROM deployments WHERE monitor_id=? AND observed_at>=? AND state IN ('success','failure','error')", m.id, to - 7 * DAY), one<{ n: number; quick: number | null }>(c.db, "SELECT COUNT(*) AS n, SUM(confirmed_at-first_bad_at<=1800000) AS quick FROM incidents WHERE monitor_id=? AND lifecycle='resolved' AND confirmed_at>=?", m.id, to - 7 * DAY)]);
    const b = baseline(hist);
    return {
      range, from: iso(from), to: iso(to), resolution: daily ? 'day' : 'check', points, days, samples: daily ? h.reduce((a, x) => a + x, 0) : ok.length, percentileMethod: daily ? 'histogram_estimate' : 'nearest_rank', p50Ms: daily ? histogramPercentile(h, 50) : percentile(ok, 50), p95Ms: daily ? histogramPercentile(h, 95) : percentile(ok, 95),
      availability: daily ? availability(sum(inRange, 'ok'), sum(inRange, 'known'), sum(inRange, 'expected')) : availability(ok.length, kept.filter((k) => k.r && (k.r.result === 'ok' || k.r.result === 'fail')).length, slots.length),
      threshold: { ms: Math.round(b.threshold), samples: b.samples, medianMs: b.median, madMs: b.mad, warmup: b.warmup }, markers: marks.map((d) => ({ at: iso(d.observed_at), label: `Deployed ${d.sha.slice(0, 7)}` })), computationVersion: COMPUTATION_VERSION,
      score: healthScore({ observed: wa.known, coverage: wa.coverage, availability: wa.availability, withinBudget: wa.ok ? sum(week, 'within_budget') / wa.ok : null, incidentFree: wa.known ? sum(week, 'streak_free') / wa.known : null, deploySuccess: dp!.n ? (dp!.ok ?? 0) / dp!.n : null, quickRecovery: rec!.n ? (rec!.quick ?? 0) / rec!.n : null }),
    };
  },
  'GET /maintenance': async (c) => {
    const [t, id] = readCursor(c.query.cursor);
    const p = paginate(await all<{ id: string; monitor_id: string; service: string; start_at: number; end_at: number; message: string }>(c.db, 'SELECT x.*, m.name AS service FROM maintenance x JOIN monitors m ON m.id=x.monitor_id WHERE x.owner_id=? AND (x.start_at<? OR (x.start_at=? AND x.id<?)) ORDER BY x.start_at DESC, x.id DESC LIMIT ?', c.owner, t, t, id, c.query.limit + 1), c.query.limit, (r) => [r.start_at, r.id]);
    return paged(p.items.map((r) => ({ id: r.id, monitorId: r.monitor_id, service: r.service, startsAt: iso(r.start_at), endsAt: iso(r.end_at), message: r.message })), p.next);
  },
  'POST /maintenance': async (c) => {
    const m = await monitorRow(c, c.owner, c.body.monitorId), s = Date.parse(c.body.startsAt), e = Date.parse(c.body.endsAt);
    if (e <= s || e - s > 7 * DAY) throw new HttpError(400, 'bad_request', 'End must be after start, within seven days.', { fieldErrors: { endsAt: 'Choose an end within seven days of the start.' } });
    // Past windows would rewrite history that has already been measured.
    if (s < c.now - MINUTE) throw new HttpError(400, 'bad_request', 'Maintenance must start now or later.', { fieldErrors: { startsAt: 'Choose a time from now on.' } });
    const id = newId(); await run(c.db, 'INSERT INTO maintenance (id,owner_id,monitor_id,start_at,end_at,message,created_at) VALUES (?,?,?,?,?,?,?)', id, c.owner, m.id, s, e, c.body.message, c.now);
    return { id, monitorId: m.id, service: m.name, startsAt: iso(s), endsAt: iso(e), message: c.body.message };
  },
  'DELETE /maintenance/:id': async (c) => {
    const r = await one<{ start_at: number; end_at: number }>(c.db, 'SELECT start_at, end_at FROM maintenance WHERE id=? AND owner_id=?', c.params.id, c.owner); if (!r) throw notFound();
    if (r.end_at <= c.now) throw conflict('This window has already ended and is part of history.');
    // An active window is closed now, so elapsed slots stay excluded.
    await run(c.db, r.start_at < c.now ? 'UPDATE maintenance SET end_at=? WHERE id=?' : 'DELETE FROM maintenance WHERE start_at>=? AND id=?', c.now, c.params.id); return null;
  },
});
