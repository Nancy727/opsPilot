import { availability, chunk, describeFingerprint, intentOf, KNOWLEDGE, MINUTE, rank, redact, ruleAnswer, ruleDiagnosis, safeMarkdown, terms, type Candidate, type Diagnosis, type EvidenceItem, type Match, type Snapshot, expectedSlots } from '@opspilot/domain';
import { actionDto, approve, getAction, propose, type ActionRow } from './actions';
import { infer } from './ai';
import { deploymentsDto, docDto, INC, incidentDto, incidentRow, monitorRow, type DepRow, type DocRow, type IncRow } from './dto';
import type { Ctx } from './env';
import { guardedVersion, insertEvent, insertEvidence } from './monitoring';
import { cadence } from './quota';
import { handlers, paged, type H } from './router';
import { exclusions } from './scheduler';
import { all, audit, conflict, HttpError, iso, isGuard, isoN, newId, notFound, one, paginate, readCursor, run } from './util';

export async function retrieve(c: Ctx, owner: string, q: { text: string; fingerprint?: string | null; monitorId?: string | null }): Promise<Match[]> {
  const t = terms(q.text).slice(0, 40);
  const cols = 'SELECT k.id AS chunkId, d.id AS documentId, d.title, k.text, d.signature, d.monitor_id AS monitorId, d.verified, d.updated_at AS updatedAt';
  // The owner filter is inside every branch, before ranking sees anything.
  const rows = await all<Omit<Candidate, 'verified'> & { verified: number }>(c.db, `SELECT * FROM (${cols}, 1000 AS hits FROM documents d JOIN chunks k ON k.document_id=d.id WHERE d.owner_id=? AND d.archived=0 AND d.signature=? ${t.length ? `UNION ALL ${cols}, COUNT(*) AS hits FROM terms x JOIN chunks k ON k.id=x.chunk_id JOIN documents d ON d.id=k.document_id WHERE x.owner_id=? AND d.owner_id=x.owner_id AND d.archived=0 AND x.term IN (${t.map(() => '?').join(',')}) GROUP BY k.id` : ''}) ORDER BY hits DESC LIMIT ${KNOWLEDGE.candidates * 2}`, owner, q.fingerprint ?? '', ...(t.length ? [owner, ...t] : []));
  const seen = new Set<string>();
  return rank(q, rows.filter((r) => !seen.has(r.chunkId) && seen.add(r.chunkId)).map((r) => ({ ...r, verified: !!r.verified })));
}
interface EvRow { id: string; kind: EvidenceItem['kind']; safe_excerpt: string; url: string | null; at: number | null; snapshot_version: number }
const evidenceOf = (c: Ctx, id: string) => all<EvRow>(c.db, 'SELECT * FROM evidence WHERE incident_id=? ORDER BY COALESCE(at, created_at), id LIMIT 60', id);
async function buildSnapshot(c: H, i: IncRow, question = ''): Promise<{ snap: Snapshot; matches: Match[] }> {
  const ev = await evidenceOf(c, i.id), excerpt = ev.filter((e) => e.kind === 'excerpt').map((e) => e.safe_excerpt).join(' ').slice(0, 2000);
  const matches = await retrieve(c, c.owner, { text: question ? question : `${describeFingerprint(i.fingerprint)} ${excerpt}`, fingerprint: i.fingerprint, monitorId: i.monitor_id });
  return { matches, snap: { version: i.snapshot_version, service: i.service, fingerprint: i.fingerprint, severity: i.severity, lifecycle: i.lifecycle, items: [...ev.map((e) => ({ id: e.id, kind: e.kind, text: e.safe_excerpt, at: e.at, url: e.url })), ...matches.map((m) => ({ id: `doc-${m.sourceId}`, kind: 'knowledge' as const, text: `${m.title}: ${m.excerpt.slice(0, 300)}`, at: m.updatedAt }))] } };
}
interface DiagRow { id: string; evidence_version: number; engine: 'rules' | 'ai'; fallback_reason: string | null; validated_json: string; created_at: number }
const diagDto = (d: DiagRow) => ({ id: d.id, engine: d.engine, fallbackReason: d.fallback_reason, evidenceVersion: d.evidence_version, createdAt: iso(d.created_at), result: JSON.parse(d.validated_json) as Diagnosis });
const optedIn = async (c: H) => !!(await one<{ x: number }>(c.db, 'SELECT ai_opt_in AS x FROM users WHERE id=?', c.owner))?.x;
export interface RunRow { id: string; monitor_id: string | null; repo: string; workflow: string; branch: string; sha: string; run_id: string; attempt: number; status: string; conclusion: string | null; url: string | null; observed_at: number }
export const runDto = (r: RunRow) => ({ id: r.id, monitorId: r.monitor_id, repo: r.repo, workflow: r.workflow, branch: r.branch, sha: r.sha, runId: r.run_id, attempt: r.attempt, status: r.status, conclusion: r.conclusion, url: r.url, at: iso(r.observed_at) });
const guard = async (f: () => Promise<unknown>) => { try { await f(); } catch (e) { if (isGuard(e)) throw conflict(); throw e; } };

/** Rebuilds chunks and index terms together with the document row. */
export function indexDocument(c: Ctx, owner: string, id: string, title: string, body: string): D1PreparedStatement[] {
  const parts = chunk(body); if (parts.length > KNOWLEDGE.maxChunks) throw new HttpError(413, 'too_large', `This document makes ${parts.length} sections. The limit is ${KNOWLEDGE.maxChunks}. Split it into smaller runbooks.`);
  const st = [c.db.prepare('DELETE FROM chunks WHERE document_id=? AND owner_id=?').bind(id, owner)];
  parts.forEach((text, n) => { const cid = newId(); st.push(c.db.prepare('INSERT INTO chunks (id,owner_id,document_id,ordinal,text) VALUES (?,?,?,?,?)').bind(cid, owner, id, n, text), c.db.prepare('INSERT OR IGNORE INTO terms (owner_id,term,chunk_id) SELECT ?, value, ? FROM json_each(?)').bind(owner, cid, JSON.stringify(terms(`${title} ${text}`).slice(0, 250)))); });
  return st;
}
async function createDocument(c: H, d: { title: string; body: string; origin: DocRow['origin']; signature?: string | null; incidentId?: string | null; monitorId?: string | null; verified?: boolean }) {
  const id = newId(), title = redact(d.title).text, body = safeMarkdown(redact(d.body).text); if (!body) throw new HttpError(400, 'bad_request', 'The document is empty after unsafe markup was removed.');
  const st = indexDocument(c, c.owner, id, title, body);
  const r = await c.db.batch([c.db.prepare('INSERT INTO documents (id,owner_id,title,body,origin,signature,incident_id,monitor_id,verified,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM documents WHERE owner_id=?)<?').bind(id, c.owner, title, body, d.origin, d.signature ?? null, d.incidentId ?? null, d.monitorId ?? null, d.verified ? 1 : 0, c.now, c.now, c.owner, KNOWLEDGE.maxDocs), ...st]).catch((e) => { if (/FOREIGN KEY/i.test(String(e))) return null; throw e; });
  if (!r?.[0]?.meta.changes) throw new HttpError(429, 'quota_exceeded', `The limit is ${KNOWLEDGE.maxDocs} documents. Delete one to add another.`);
  return docDto((await one<DocRow>(c.db, 'SELECT * FROM documents WHERE id=?', id))!);
}
const getDoc = async (c: H, id: string) => { const d = await one<DocRow>(c.db, 'SELECT * FROM documents WHERE id=? AND owner_id=?', id, c.owner); if (!d) throw notFound(); return d; };

export const incidentHandlers = handlers({
  'GET /incidents': async (c) => {
    const q = c.query, [t, id] = readCursor(q.cursor), w = ['i.owner_id=?', '(i.detected_at<? OR (i.detected_at=? AND i.id<?))'], a: (string | number)[] = [c.owner, t, t, id];
    if (q.monitorId) { w.push('i.monitor_id=?'); a.push(q.monitorId); } if (q.severity) { w.push('i.severity=?'); a.push(q.severity); }
    if (q.lifecycle === 'active') w.push("i.lifecycle<>'resolved'"); else if (q.lifecycle) { w.push('i.lifecycle=?'); a.push(q.lifecycle); }
    if (q.from) { w.push('i.detected_at>=?'); a.push(Date.parse(q.from)); } if (q.to) { w.push('i.detected_at<=?'); a.push(Date.parse(q.to)); }
    const p = paginate(await all<IncRow>(c.db, `${INC} WHERE ${w.join(' AND ')} ORDER BY i.detected_at DESC, i.id DESC LIMIT ?`, ...a, q.limit + 1), q.limit, (r) => [r.detected_at, r.id]);
    return paged(p.items.map(incidentDto), p.next);
  },
  'GET /incidents/:id': async (c) => {
    const i = await incidentRow(c, c.owner, c.params.id);
    const [ev, evd, dg, ac, runs] = await Promise.all([all<{ id: string; type: string; at: number; text: string; actor: 'system' | 'owner' | 'github' }>(c.db, 'SELECT * FROM events WHERE incident_id=? ORDER BY at, rowid LIMIT 200', i.id), evidenceOf(c, i.id), one<DiagRow>(c.db, 'SELECT * FROM diagnoses WHERE incident_id=? ORDER BY created_at DESC LIMIT 1', i.id), all<ActionRow>(c.db, 'SELECT * FROM actions WHERE incident_id=? ORDER BY created_at DESC LIMIT 10', i.id), i.lifecycle === 'resolved' ? [] : all<RunRow>(c.db, "SELECT w.*, r.full_name AS repo FROM workflow_runs w JOIN repositories r ON r.id=w.repo_ref WHERE w.owner_id=? AND w.monitor_id=? AND w.status='completed' AND w.conclusion='failure' ORDER BY w.observed_at DESC LIMIT 5", c.owner, i.monitor_id)]);
    return { incident: incidentDto(i), events: ev.map((e) => ({ id: e.id, type: e.type, at: iso(e.at), text: e.text, actor: e.actor })), evidence: evd.map((e) => ({ id: e.id, kind: e.kind, text: e.safe_excerpt, at: isoN(e.at), url: e.url, snapshotVersion: e.snapshot_version })), diagnosis: dg && diagDto(dg), actions: ac.map((a) => actionDto(a, c.now)), candidateRuns: runs.map(runDto), reviewRequired: !!i.review_required };
  },
  'GET /incidents/:id/report': async (c) => {
    const i = await incidentRow(c, c.owner, c.params.id), m = await monitorRow(c, c.owner, i.monitor_id), end = i.confirmed_at ?? c.now;
    const [ev, evd, dg, ac, known, p] = await Promise.all([all<{ type: string; at: number; text: string }>(c.db, 'SELECT type, at, text FROM events WHERE incident_id=? ORDER BY at, rowid LIMIT 200', i.id), evidenceOf(c, i.id), one<DiagRow>(c.db, 'SELECT * FROM diagnoses WHERE incident_id=? ORDER BY created_at DESC LIMIT 1', i.id), all<ActionRow>(c.db, "SELECT * FROM actions WHERE incident_id=? AND state NOT IN ('proposed','expired','declined') ORDER BY created_at", i.id), one<{ n: number }>(c.db, "SELECT COUNT(*) AS n FROM checks WHERE monitor_id=? AND kind='scheduled' AND result IN ('ok','fail') AND slot BETWEEN ? AND ?", m.id, i.first_bad_at, end), cadence(c)]);
    const exp = m.bucket === null ? 0 : expectedSlots(i.first_bad_at, i.confirmed_at ? end + 1 : end - MINUTE, m.bucket, await exclusions(c, m.id, i.first_bad_at, end), p).length, a = availability(0, known!.n, exp);
    return { title: `Postmortem: ${i.service}`, service: i.service, environment: i.environment, severity: i.severity, lifecycle: i.lifecycle, firstBadAt: iso(i.first_bad_at), detectedAt: iso(i.detected_at), acknowledgedAt: isoN(i.acknowledged_at), recoveredAt: isoN(i.recovered_at), confirmedAt: isoN(i.confirmed_at), durationMinutes: incidentDto(i).durationMinutes, coverage: { expected: Math.max(a.expected, a.known), known: a.known }, cause: i.cause, timeline: ev.filter((e) => e.type !== 'prevention').map((e) => ({ at: iso(e.at), type: e.type, text: e.text })), evidence: evd.map((e) => ({ id: e.id, text: e.safe_excerpt })), actions: ac.map((x) => ({ state: x.state, text: `Retry failed jobs in ${x.repo}, run ${x.run_id}.` })), diagnosis: dg && (JSON.parse(dg.validated_json) as Diagnosis), prevention: ev.filter((e) => e.type === 'prevention').map((e) => e.text) };
  },
  'POST /incidents/:id/acknowledge': async (c) => {
    const i = await incidentRow(c, c.owner, c.params.id);
    if (i.lifecycle === 'resolved') throw conflict('This incident is already resolved.'); if (i.acknowledged_at) return incidentDto(i);
    await guard(() => c.db.batch([c.db.prepare(`UPDATE incidents SET ${guardedVersion}, acknowledged_at=?, lifecycle=CASE lifecycle WHEN 'open' THEN 'acknowledged' ELSE lifecycle END, updated_at=? WHERE id=?`).bind(c.body.version, c.now, c.now, i.id), insertEvent(c, c.owner, i.id, 'acknowledged', 'owner', 'Owner acknowledged. This does not change the health status.', c.now)]));
    return incidentDto(await incidentRow(c, c.owner, i.id));
  },
  'POST /incidents/:id/notes': async (c) => {
    const i = await incidentRow(c, c.owner, c.params.id), { kind, version } = c.body, text = redact(c.body.text).text, id = newId();
    if (new TextEncoder().encode(text).length > 8192) throw new HttpError(413, 'too_large', 'Excerpts are limited to 8 KiB.');
    if (kind === 'review' && !i.review_required) throw conflict('There is no retry waiting for review.');
    const st = [c.db.prepare(`UPDATE incidents SET ${guardedVersion}, updated_at=?${kind === 'cause' ? ', cause=?' : ''}${kind === 'review' ? ', review_required=0' : ''}${kind === 'excerpt' ? ', snapshot_version=snapshot_version+1' : ''} WHERE id=?`).bind(...[version, c.now, ...(kind === 'cause' ? [text] : []), i.id]), insertEvent(c, c.owner, i.id, kind, 'owner', kind === 'excerpt' ? 'Owner approved a redacted log excerpt as evidence.' : text, c.now, id)];
    if (kind === 'excerpt') st.push(insertEvidence(c, c.owner, i.id, { id: `excerpt-${id}`, kind: 'excerpt', text, at: c.now }, i.snapshot_version + 1));
    await guard(() => c.db.batch(st));
    return { id, type: kind, at: iso(c.now), text: kind === 'excerpt' ? 'Owner approved a redacted log excerpt as evidence.' : text, actor: 'owner' as const };
  },
  'POST /incidents/:id/diagnose': async (c) => {
    const i = await incidentRow(c, c.owner, c.params.id), { snap } = await buildSnapshot(c, i), ai = await infer(c, c.owner, await optedIn(c), snap), result = ai.result ?? ruleDiagnosis(snap), id = newId(), engine = ai.result ? 'ai' as const : 'rules' as const;
    await run(c.db, 'INSERT INTO diagnoses (id,owner_id,incident_id,evidence_version,engine,fallback_reason,validated_json,created_at) VALUES (?,?,?,?,?,?,?,?)', id, c.owner, i.id, snap.version, engine, ai.reason, JSON.stringify(result), c.now);
    return { id, engine, fallbackReason: ai.reason, evidenceVersion: snap.version, createdAt: iso(c.now), result };
  },
  'POST /incidents/:id/ask': async (c) => {
    const i = await incidentRow(c, c.owner, c.params.id), q = redact(c.body.question).text, intent = intentOf(q), { snap, matches } = await buildSnapshot(c, i, intent === 'other' ? q : '');
    const src = (ids: string[]) => ids.map((id) => { const m = matches.find((x) => x.sourceId === id || `doc-${x.sourceId}` === id), e = snap.items.find((x) => x.id === id); return m ? { id: m.sourceId, title: m.title, excerpt: m.excerpt, updatedAt: iso(m.updatedAt), score: m.score, components: m.components } : { id, title: e?.kind ?? 'evidence', excerpt: e?.text ?? '', updatedAt: isoN(e?.at), score: null, components: null }; });
    if (intent === 'other') { const ai = await infer(c, c.owner, await optedIn(c), snap, { q, history: c.body.history }); if (ai.result) { const r = ai.result; return { text: [r.summary, ...r.hypotheses.map((h) => `Possible: ${h.text} Missing: ${h.missing}.`), ...r.nextChecks.map((n) => `Next: ${n}`)].join('\n'), engine: 'ai' as const, sources: src([...new Set([...r.facts, ...r.hypotheses].flatMap((x) => x.evidenceIds))]) }; } }
    const a = ruleAnswer(q, snap, matches); return { text: a.text, engine: 'rules' as const, sources: src(a.sourceIds) };
  },
  'POST /incidents/:id/proposals': async (c) => propose(c, c.owner, await incidentRow(c, c.owner, c.params.id), c.body.runId),
  'POST /incidents/:id/save-fix': async (c) => {
    const i = await incidentRow(c, c.owner, c.params.id); if (i.lifecycle !== 'resolved' || !i.confirmed_at) throw conflict('A fix can be saved as verified only after recovery is confirmed by two healthy scheduled checks.');
    return createDocument(c, { title: c.body.title, body: c.body.body, origin: 'incident_fix', signature: i.fingerprint, incidentId: i.id, monitorId: i.monitor_id, verified: true });
  },
  'GET /actions/:id': async (c) => actionDto(await getAction(c, c.owner, c.params.id), c.now),
  'POST /actions/:id/approve': (c) => approve(c, c.owner, c.params.id, c.body.approvalToken, c.body.version),
  'POST /actions/:id/decline': async (c) => {
    const a = await getAction(c, c.owner, c.params.id);
    if (!(await run(c.db, "UPDATE actions SET state='declined', version=version+1, updated_at=?, history=json_insert(history,'$[#]',json_object('state','declined','at',?)) WHERE id=? AND state='proposed' AND version=?", c.now, c.now, a.id, c.body.version))) throw conflict('This proposal can no longer be declined.');
    await c.db.batch([insertEvent(c, c.owner, a.incident_id, 'retry_declined', 'owner', 'Owner declined the proposed retry.', c.now), audit(c.db, c.owner, c.owner, 'action.decline', a.id, 'ok', c.now)]); return actionDto(await getAction(c, c.owner, a.id), c.now);
  },
  'GET /deployments': async (c) => {
    const q = c.query, [t, id] = readCursor(q.cursor), w = ['d.owner_id=?', '(d.observed_at<? OR (d.observed_at=? AND d.id<?))'], a: (string | number)[] = [c.owner, t, t, id];
    if (q.monitorId) { w.push('d.monitor_id=?'); a.push(q.monitorId); } if (q.repo) { w.push('r.full_name=?'); a.push(q.repo); }
    const p = paginate(await all<DepRow>(c.db, `SELECT d.*, r.full_name AS repo FROM deployments d JOIN repositories r ON r.id=d.repo_ref WHERE ${w.join(' AND ')} ORDER BY d.observed_at DESC, d.id DESC LIMIT ?`, ...a, Math.min(q.limit, 20) + 1), Math.min(q.limit, 20), (r) => [r.observed_at, r.id]); return paged(await deploymentsDto(c, c.owner, p.items), p.next);
  },
  'GET /runs': async (c) => {
    const q = c.query, [t, id] = readCursor(q.cursor), w = ['w.owner_id=?', '(w.observed_at<? OR (w.observed_at=? AND w.id<?))'], a: (string | number)[] = [c.owner, t, t, id];
    if (q.monitorId) { w.push('w.monitor_id=?'); a.push(q.monitorId); } if (q.repo) { w.push('r.full_name=?'); a.push(q.repo); }
    const p = paginate(await all<RunRow>(c.db, `SELECT w.*, r.full_name AS repo FROM workflow_runs w JOIN repositories r ON r.id=w.repo_ref WHERE ${w.join(' AND ')} ORDER BY w.observed_at DESC, w.id DESC LIMIT ?`, ...a, q.limit + 1), q.limit, (r) => [r.observed_at, r.id]); return paged(p.items.map(runDto), p.next);
  },
  'GET /documents': async (c) => {
    const q = c.query, arch = q.archived === 'true' ? 1 : 0;
    if (q.query?.trim()) { const m = await retrieveText(c, q.query, arch); return paged(m.slice(0, q.limit).map(docDto), null); }
    const [t, id] = readCursor(q.cursor), p = paginate(await all<DocRow>(c.db, 'SELECT * FROM documents WHERE owner_id=? AND archived=? AND (updated_at<? OR (updated_at=? AND id<?)) ORDER BY updated_at DESC, id DESC LIMIT ?', c.owner, arch, t, t, id, q.limit + 1), q.limit, (d) => [d.updated_at, d.id]); return paged(p.items.map(docDto), p.next);
  },
  'POST /documents': async (c) => { if (c.body.monitorId) await monitorRow(c, c.owner, c.body.monitorId); return createDocument(c, c.body); },
  'GET /documents/:id': async (c) => docDto(await getDoc(c, c.params.id)),
  'PATCH /documents/:id': async (c) => {
    const d = await getDoc(c, c.params.id), b = c.body; if (b.monitorId) await monitorRow(c, c.owner, b.monitorId);
    const title = b.title === undefined ? d.title : redact(b.title).text, body = b.body === undefined ? d.body : safeMarkdown(redact(b.body).text), changed = b.title !== undefined || b.body !== undefined; if (!body) throw new HttpError(400, 'bad_request', 'The document cannot be empty.');
    // Edited text is no longer the text that was verified.
    await guard(() => c.db.batch([c.db.prepare(`UPDATE documents SET ${guardedVersion}, title=?, body=?, monitor_id=?, archived=?, verified=?, updated_at=? WHERE id=? AND owner_id=?`).bind(b.version, title, body, b.monitorId === undefined ? d.monitor_id : b.monitorId, b.archived === undefined ? d.archived : +b.archived, b.body !== undefined && body !== d.body ? 0 : d.verified, c.now, d.id, c.owner), ...(changed ? indexDocument(c, c.owner, d.id, title, body) : [])]));
    return docDto(await getDoc(c, d.id));
  },
  'DELETE /documents/:id': async (c) => { if (!(await run(c.db, 'DELETE FROM documents WHERE id=? AND owner_id=?', c.params.id, c.owner))) throw notFound(); await run(c.db, "DELETE FROM pins WHERE owner_id=? AND resource_type='document' AND resource_id=?", c.owner, c.params.id); return null; },
});
async function retrieveText(c: H, q: string, archived: number): Promise<DocRow[]> {
  const t = terms(q).slice(0, 40); if (!t.length) return [];
  return all<DocRow>(c.db, `SELECT d.* FROM (SELECT k.document_id AS id, COUNT(DISTINCT x.term) AS n FROM terms x JOIN chunks k ON k.id=x.chunk_id WHERE x.owner_id=? AND x.term IN (${t.map(() => '?').join(',')}) GROUP BY k.document_id) h JOIN documents d ON d.id=h.id WHERE d.owner_id=? AND d.archived=? ORDER BY h.n DESC, d.updated_at DESC LIMIT 50`, c.owner, ...t, c.owner, archived);
}
