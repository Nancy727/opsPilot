import { correlate, pipelineDiagnosis, recoveryVerdict, terms, type Diagnosis, type EvidenceItem, type RecoveryCheck, type Related, type Signal, type Snapshot, MINUTE, HOUR, DAY } from '@opspilot/domain';
import { readLog, type Hint, type Location, type LogReport } from '@opspilot/domain/logs';
import { classifyFailure, KINDS, type Kind } from '@opspilot/domain/classify';
import { AI_CONSENT, type Analysis, type PipelineRun, type RunDetail } from '@opspilot/contracts';
import { aiOptIn, infer } from './ai';
import { appConfig, gh, installationToken, ProviderError } from './github';
import { aiReady, type Ctx } from './env';
import { recall, retrieve } from './search';
import { all, HttpError, iso, isoN, newId, notFound, one, run, unb64 } from './util';

export const FAILED = ['failure', 'timed_out', 'unstable', 'startup_failure'];
export const isFailed = (c: string | null) => !!c && FAILED.includes(c);
const FSQL = `(${FAILED.map((f) => `'${f}'`).join(',')})`;
export interface RunRow { id: string; owner_id: string; provider: 'github' | 'jenkins'; source: string; repo_ref: string | null; connector_id: string | null; external_id: string; attempt: number; name: string; branch: string | null; sha: string | null; status: 'queued' | 'running' | 'completed'; conclusion: string | null; url: string | null; started_at: number | null; finished_at: number | null; observed_at: number; log_state: 'none' | 'pending' | 'ready' | 'unavailable'; log_detail: string | null; log_tries: number; mon: string | null; repo: string | null; repo_id: string | null; code_ref: string | null; service: string | null; a_stage: string | null; a_step: string | null; a_error: string | null }
export const RUN = `SELECT p.*, COALESCE(r.monitor_id,l.monitor_id) AS mon, COALESCE(r.full_name,lr.full_name) AS repo, COALESCE(r.repo_id,lr.repo_id) AS repo_id, COALESCE(p.repo_ref,l.repo_ref) AS code_ref, m.name AS service, a.stage AS a_stage, a.step AS a_step, a.error_text AS a_error FROM pipeline_runs p LEFT JOIN repositories r ON r.id=p.repo_ref LEFT JOIN links l ON p.provider='jenkins' AND l.owner_id=p.owner_id AND l.kind='jenkins' AND l.key=p.source LEFT JOIN repositories lr ON lr.id=l.repo_ref LEFT JOIN monitors m ON m.id=COALESCE(r.monitor_id,l.monitor_id) LEFT JOIN analyses a ON a.run_id=p.id AND a.attempt=p.attempt`;
export const runRow = async (c: Ctx, owner: string, id: string) => { const r = await one<RunRow>(c.db, `${RUN} WHERE p.id=? AND p.owner_id=?`, id, owner); if (!r) throw notFound(); return r; };
export const runDto = (r: RunRow): PipelineRun => ({ id: r.id, provider: r.provider, source: r.source, name: r.name, externalId: r.external_id, attempt: r.attempt, branch: r.branch, sha: r.sha, status: r.status, conclusion: r.conclusion, url: r.url, monitorId: r.mon, service: r.service, repo: r.repo, startedAt: isoN(r.started_at), finishedAt: isoN(r.finished_at), at: iso(r.observed_at), durationSeconds: r.started_at && r.finished_at ? Math.max(0, Math.round((r.finished_at - r.started_at) / 1000)) : null, logState: r.log_state, logDetail: r.log_detail, failedStage: r.a_stage ?? r.a_step, errorText: r.a_error });

/* Ingestion */
export interface Incoming { provider: 'github' | 'jenkins'; source: string; repoRef: string | null; connectorId: string | null; externalId: string; attempt: number; name: string; branch: string | null; sha: string | null; status: RunRow['status']; conclusion: string | null; url: string | null; startedAt: number | null; finishedAt: number | null; at: number; logState: RunRow['log_state'] }
/** Later attempts replace earlier ones and a finished attempt never goes back to running. */
export const upsertRun = (c: Ctx, owner: string, i: Incoming, id = newId()) => c.db.prepare("INSERT INTO pipeline_runs (id,owner_id,provider,source,repo_ref,connector_id,external_id,attempt,name,branch,sha,status,conclusion,url,started_at,finished_at,observed_at,log_state) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (owner_id,provider,source,external_id) DO UPDATE SET attempt=excluded.attempt, status=excluded.status, conclusion=excluded.conclusion, branch=COALESCE(excluded.branch,branch), sha=COALESCE(excluded.sha,sha), started_at=COALESCE(excluded.started_at,started_at), finished_at=excluded.finished_at, observed_at=excluded.observed_at, log_state=excluded.log_state, log_detail=NULL, log_tries=0 WHERE excluded.attempt>attempt OR (excluded.attempt=attempt AND status<>'completed')").bind(id, owner, i.provider, i.source, i.repoRef, i.connectorId, i.externalId, i.attempt, i.name, i.branch, i.sha, i.status, i.conclusion, i.url, i.startedAt, i.finishedAt, i.at, i.logState);
/** A pass on the same pipeline and branch marks its remembered failures as fixed. */
export const markFixed = (c: Ctx, owner: string, i: Pick<Incoming, 'provider' | 'source' | 'name' | 'branch'>) => c.db.prepare("UPDATE memories SET resolved=1 WHERE owner_id=? AND kind='pipeline' AND resolved=0 AND ref_id IN (SELECT id FROM pipeline_runs WHERE owner_id=? AND provider=? AND source=? AND name=? AND branch IS ? ORDER BY observed_at DESC LIMIT 50)").bind(owner, owner, i.provider, i.source, i.name, i.branch);

/* Repository access */
export interface CodeAccess { token: string; repo: string }
export async function codeAccess(c: Ctx, owner: string, ref: string | null, permissions: Record<string, string> = { metadata: 'read', contents: 'read' }): Promise<CodeAccess | null> {
  if (!ref || !appConfig(c, 'github')) return null;
  const r = await one<{ external_id: string; repo_id: string; full_name: string }>(c.db, "SELECT i.external_id, r.repo_id, r.full_name FROM repositories r JOIN integrations i ON i.id=r.integration_id AND i.provider='github' AND i.revoked_at IS NULL WHERE r.id=? AND r.owner_id=?", ref, owner);
  return r ? { token: await installationToken(c, 'github', r.external_id, [r.repo_id], permissions), repo: r.full_name } : null;
}
const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');
export async function readSource(c: Ctx, a: CodeAccess, path: string, ref: string): Promise<{ text: string; blob: string } | null> {
  try { const f = (await gh<{ type?: string; size: number; sha: string; content?: string; encoding?: string }>(c, `/repos/${a.repo}/contents/${enc(path)}?ref=${encodeURIComponent(ref)}`, a.token)).data; return f.type === 'file' && f.encoding === 'base64' && f.size <= 200 * 1024 ? { text: new TextDecoder().decode(unb64((f.content ?? '').replace(/\s/g, ''))), blob: f.sha } : null; }
  catch (e) { if (e instanceof ProviderError && e.status === 404) return null; throw e; }
}
export async function listFolder(c: Ctx, a: CodeAccess, dir: string, ref: string): Promise<string[]> {
  try { const f = (await gh<{ name: string }[]>(c, `/repos/${a.repo}/contents/${enc(dir)}?ref=${encodeURIComponent(ref)}`, a.token)).data; return Array.isArray(f) ? f.map((x) => x.name).slice(0, 1000) : []; } catch (e) { if (e instanceof ProviderError && e.status === 404) return []; throw e; }
}

/* Logs */
const LOG_HOST = /(?:^|\.)(?:blob\.core\.windows\.net|githubusercontent\.com)$/, KEEP = 96 * 1024, MOST = 20 * 1024 * 1024;
/** Keeps only the end of a log. Failures are at the end, and the rest is never held in memory. */
async function tail(res: Response): Promise<{ text: string; partial: boolean }> {
  const r = res.body?.getReader(); if (!r) return { text: '', partial: false }; const parts: Uint8Array[] = []; let held = 0, total = 0;
  for (;;) { const { done, value } = await r.read(); if (done) break; const v = value as Uint8Array; parts.push(v); held += v.length; total += v.length; while (parts.length > 1 && held - parts[0]!.length >= KEEP) held -= parts.shift()!.length; if (total > MOST) { await r.cancel().catch(() => {}); throw new ProviderError(413, false); } }
  const all = new Uint8Array(held); let n = 0; for (const p of parts) { all.set(p, n); n += p.length; } const cut = all.length > KEEP ? all.subarray(all.length - KEEP) : all, partial = total > cut.length, text = new TextDecoder().decode(cut); return { text: partial ? text.slice(text.indexOf('\n') + 1) : text, partial };
}
export async function jobLog(c: Ctx, token: string, repo: string, jobId: string) {
  const get = async (url: string, headers: Record<string, string>) => { try { return await c.deps.fetch(url, { redirect: 'manual', headers, signal: AbortSignal.timeout(10_000) }); } catch { throw new ProviderError(0, true); } };
  const first = await get(`${c.deps.githubApi}/repos/${repo}/actions/jobs/${jobId}/logs`, { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'OpsPilot/3.0', authorization: `Bearer ${token}` });
  if (first.status === 200) return tail(first); await first.body?.cancel(); if (first.status !== 302) throw new ProviderError(first.status, false);
  // GitHub answers with a short-lived storage address. The token is not sent there, and no other host is followed.
  const to = new URL(first.headers.get('location') ?? 'about:blank'); if (to.protocol !== 'https:' || !LOG_HOST.test(to.hostname)) throw new ProviderError(502, false);
  const res = await get(to.href, { 'user-agent': 'OpsPilot/3.0' }); if (res.status !== 200) { await res.body?.cancel(); throw new ProviderError(res.status, false); } return tail(res);
}
interface GhJob { id: number; name: string; status: string; conclusion: string | null; started_at: string | null; completed_at: string | null; steps?: { name: string; conclusion: string | null }[] }
const time = (s: string | null | undefined) => { const t = s ? Date.parse(s) : NaN; return Number.isFinite(t) ? t : null; };
export interface JobIn { id: string; name: string; status: string; conclusion: string | null; startedAt: number | null; finishedAt: number | null; steps: { name: string; conclusion: string | null }[] }
export const saveJobs = (c: Ctx, owner: string, runId: string, attempt: number, jobs: JobIn[]) => jobs.slice(0, 40).map((j, i) => c.db.prepare('INSERT INTO pipeline_jobs (run_id,owner_id,external_id,attempt,position,name,status,conclusion,started_at,finished_at,steps) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (run_id,attempt,external_id) DO UPDATE SET status=excluded.status, conclusion=excluded.conclusion, started_at=excluded.started_at, finished_at=excluded.finished_at, steps=excluded.steps').bind(runId, owner, j.id, attempt, i, j.name.slice(0, 200), j.status, j.conclusion, j.startedAt, j.finishedAt, JSON.stringify(j.steps.slice(0, 40).map((s) => ({ name: s.name.slice(0, 120), conclusion: s.conclusion })))));

/* Correlation */
export async function signals(c: Ctx, owner: string, at: number, spread = 6 * HOUR): Promise<Signal[]> {
  const a = at - spread, b = at + spread;
  const [inc, runs, dep, con, met, al] = await Promise.all([
    all<{ id: string; at: number; summary: string; mon: string; name: string; severity: 'critical' | 'warning' }>(c.db, 'SELECT i.id, i.first_bad_at AS at, i.summary, i.monitor_id AS mon, m.name, i.severity FROM incidents i JOIN monitors m ON m.id=i.monitor_id WHERE i.owner_id=? AND i.detected_at BETWEEN ? AND ? ORDER BY i.detected_at DESC LIMIT 20', owner, a, b),
    all<RunRow>(c.db, `${RUN} WHERE p.owner_id=? AND p.observed_at BETWEEN ? AND ? AND p.conclusion IN ${FSQL} ORDER BY p.observed_at DESC LIMIT 30`, owner, a, b),
    all<{ id: string; at: number; sha: string; state: string; environment: string; mon: string | null; repo: string }>(c.db, 'SELECT d.id, d.observed_at AS at, d.sha, d.state, d.environment, d.monitor_id AS mon, r.full_name AS repo FROM deployments d JOIN repositories r ON r.id=d.repo_ref WHERE d.owner_id=? AND d.observed_at BETWEEN ? AND ? ORDER BY d.observed_at DESC LIMIT 20', owner, a, b),
    all<{ id: string; name: string; state: string; at: number; mon: string | null }>(c.db, "SELECT x.id, x.name, x.state, x.bad_since AS at, l.monitor_id AS mon FROM containers x LEFT JOIN links l ON l.owner_id=x.owner_id AND l.kind='container' AND l.key=x.name WHERE x.owner_id=? AND x.bad_since BETWEEN ? AND ? LIMIT 20", owner, a, b),
    all<{ id: string; label: string; unit: string; value: number; at: number; mon: string | null }>(c.db, "SELECT x.id, x.label, x.unit, x.last_value AS value, x.breach_since AS at, l.monitor_id AS mon FROM metrics x LEFT JOIN links l ON l.owner_id=x.owner_id AND l.kind='metric' AND l.key=x.key WHERE x.owner_id=? AND x.breach_since BETWEEN ? AND ? LIMIT 10", owner, a, b),
    all<{ id: string; name: string; severity: 'critical' | 'warning' | 'info'; at: number; mon: string | null }>(c.db, "SELECT x.id, x.name, x.severity, x.starts_at AS at, l.monitor_id AS mon FROM alerts x LEFT JOIN links l ON l.owner_id=x.owner_id AND l.kind='alert' AND l.key=x.name WHERE x.owner_id=? AND x.starts_at BETWEEN ? AND ? ORDER BY x.starts_at DESC LIMIT 20", owner, a, b),
  ]);
  return [
    ...inc.map((i): Signal => ({ id: i.id, kind: 'incident', at: i.at, title: `${i.name}: ${i.summary}`, monitorId: i.mon, repo: null, sha: null, severity: i.severity, link: `/app/incidents/${i.id}` })),
    ...runs.map(runSignal),
    ...dep.map((d): Signal => ({ id: d.id, kind: 'deployment', at: d.at, title: d.state === 'pushed' ? `Commit ${d.sha.slice(0, 7)} pushed to ${d.repo}` : `Commit ${d.sha.slice(0, 7)} deployment to ${d.environment}: ${d.state}`, monitorId: d.mon, repo: d.repo, sha: d.sha, severity: ['failure', 'error'].includes(d.state) ? 'critical' : 'info', link: `/app/deployments?compare=${d.id}` })),
    ...con.map((x): Signal => ({ id: x.id, kind: 'container', at: x.at, title: `Container ${x.name} is ${x.state}`, monitorId: x.mon, repo: null, sha: null, severity: 'critical', link: '/app/infrastructure#containers' })),
    ...met.map((x): Signal => ({ id: x.id, kind: 'metric', at: x.at, title: `${x.label} above its limit, now ${x.value}${x.unit}`, monitorId: x.mon, repo: null, sha: null, severity: 'warning', link: '/app/infrastructure#metrics' })),
    ...al.map((x): Signal => ({ id: x.id, kind: 'alert', at: x.at, title: `Grafana alert: ${x.name}`, monitorId: x.mon, repo: null, sha: null, severity: x.severity, link: '/app/infrastructure#alerts' })),
  ];
}
const endOf = (r: RunRow) => r.finished_at ?? r.observed_at;
const runSignal = (r: RunRow): Signal => ({ id: r.id, kind: 'pipeline', at: endOf(r), title: `${r.name} failed${r.a_stage ? ` in ${r.a_stage}` : ''}`, monitorId: r.mon, repo: r.repo, sha: r.sha, severity: 'critical', link: `/app/pipelines/${r.id}` });
export const depsOf = (c: Ctx, owner: string) => all<{ from: string; to: string }>(c.db, 'SELECT source_id AS "from", target_id AS "to" FROM dependencies WHERE owner_id=?', owner);
export const relatedDto = (r: Related) => ({ id: r.id, kind: r.kind, at: iso(r.at), title: r.title, severity: r.severity, link: r.link, score: r.score, reasons: r.reasons, order: r.order });
export async function relatedTo(c: Ctx, owner: string, anchor: Signal) { const [s, d] = await Promise.all([signals(c, owner, anchor.at), depsOf(c, owner)]); return correlate(anchor, s, d); }

/* Memory of past failures */
export const remember = (c: Ctx, owner: string, m: { kind: 'incident' | 'pipeline'; refId: string; title: string; text: string; signature: string | null; monitorId: string | null; resolved: boolean; at: number }): D1PreparedStatement[] => {
  const id = newId(), t = JSON.stringify(terms(`${m.title} ${m.text}`).slice(0, 60));
  return [c.db.prepare('INSERT INTO memories (id,owner_id,kind,ref_id,title,text,signature,monitor_id,resolved,at) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (kind,ref_id) DO UPDATE SET title=excluded.title, text=excluded.text, signature=excluded.signature, resolved=MAX(resolved,excluded.resolved), at=excluded.at, vec_model=CASE WHEN text=excluded.text THEN vec_model ELSE NULL END').bind(id, owner, m.kind, m.refId, m.title, m.text.slice(0, 1500), m.signature, m.monitorId, m.resolved ? 1 : 0, m.at), c.db.prepare('DELETE FROM memory_terms WHERE memory_id=(SELECT id FROM memories WHERE kind=? AND ref_id=?)').bind(m.kind, m.refId), c.db.prepare('INSERT OR IGNORE INTO memory_terms (owner_id,term,memory_id) SELECT ?, j.value, x.id FROM memories x, json_each(?) j WHERE x.kind=? AND x.ref_id=?').bind(owner, t, m.kind, m.refId)];
};
/* Analysis */
type Checked = Location & { confirmed: 'confirmed' | 'not_found' | 'unchecked' };
export type Report = Omit<LogReport, 'locations' | 'excerpt' | 'hints'> & { locations: Checked[]; hints: Hint[]; kind?: Kind | null };
interface AnalysisRow { attempt: number; stage: string | null; step: string | null; signature: string | null; error_text: string | null; excerpt: string; excerpt_start: number; error_line: number | null; total_lines: number; partial: number; redactions: number; report: string; engine: 'rules' | 'ai'; fallback_reason: string | null; result: string; created_at: number }
export const analysisOf = (c: Ctx, r: Pick<RunRow, 'id'>) => one<AnalysisRow>(c.db, 'SELECT * FROM analyses WHERE run_id=? ORDER BY attempt DESC LIMIT 1', r.id);
const analysisDto = (a: AnalysisRow, r: RunRow): Analysis => { const rep = JSON.parse(a.report) as Report; return { attempt: a.attempt, stage: a.stage, step: a.step, errorText: a.error_text, errorLine: a.error_line, excerpt: a.excerpt, excerptStart: a.excerpt_start, totalLines: a.total_lines, partial: !!a.partial, redactions: a.redactions, findings: rep.findings, kind: rep.kind ? { label: rep.kind.label, probability: rep.kind.probability, sure: rep.kind.sure, because: rep.kind.because } : null, locations: rep.locations.map((l) => ({ path: l.path, line: l.line, column: l.column, logLine: l.logLine, message: l.message, confirmed: l.confirmed, url: l.confirmed === 'confirmed' && r.repo && r.sha ? `https://github.com/${r.repo}/blob/${r.sha}/${enc(l.path)}#L${l.line}` : null })), engine: a.engine, fallbackReason: a.fallback_reason, result: JSON.parse(a.result) as Diagnosis, createdAt: iso(a.created_at) }; };
export interface LogIn { text: string; partial: boolean; stage: string | null; step: string | null; /** Set when only the stored excerpt is read again: the lines before it, the full length and the secrets already removed. */ again?: { before: number; total: number; redactions: number } }
const VAGUE = ['build_failed', 'python_traceback', 'http_4xx', 'http_5xx'];
export async function storeAnalysis(c: Ctx, r: RunRow, log: LogIn, useAi: boolean, access: CodeAccess | null = null): Promise<void> {
  const raw = readLog(log.text), n = log.again?.before ?? 0, rep: LogReport = !log.again ? raw : { ...raw, totalLines: log.again.total, redactions: log.again.redactions, excerptStart: raw.excerptStart + n, excerptEnd: raw.excerptEnd + n, errorLine: raw.errorLine && raw.errorLine + n, findings: raw.findings.map((f) => ({ ...f, lines: f.lines.map((x) => x + n) })), locations: raw.locations.map((l) => ({ ...l, logLine: l.logLine + n })), hints: raw.hints.map((h) => ({ ...h, logLine: h.logLine + n })) }, stage = log.stage ?? rep.stage, code = access ?? (await codeAccess(c, r.owner_id, r.code_ref).catch(() => null)), files = new Map<string, number | null>();
  // A line from a log counts as a source location only after the file is read at that commit.
  if (code && r.sha) for (const p of [...new Set(rep.locations.map((l) => l.path))].slice(0, 2)) try { const s = await readSource(c, code, p, r.sha); files.set(p, s ? s.text.split('\n').length : null); } catch (e) { if (!(e instanceof ProviderError)) throw e; }
  const locations = rep.locations.map((l): Checked => ({ ...l, confirmed: !files.has(l.path) ? 'unchecked' : (files.get(l.path) ?? 0) >= l.line ? 'confirmed' : 'not_found' })).sort((a, b) => +(b.confirmed === 'confirmed') - +(a.confirmed === 'confirmed'));
  const rel = (await relatedTo(c, r.owner_id, { ...runSignal(r) })).filter((x) => x.order === 'before').slice(0, 4), part = (i: number) => rep.excerpt.split('\n').slice(i, i + 12).join('\n'), focus = Math.max(0, (rep.errorLine ?? rep.excerptStart) - rep.excerptStart - 2);
  // The model reads the log around the error. Saved runbooks and earlier failures are then looked up by what it says.
  const kind = classifyFailure(rep.excerpt), ask = { text: [`${r.provider === 'jenkins' ? 'Jenkins build' : 'Workflow'} ${r.name} failed`, rep.locations[0]?.path.split('/').pop(), rep.errorText, rep.findings.find((f) => !VAGUE.includes(f.signature))?.title].filter(Boolean).join('. ') || r.name }, [docs, past] = await Promise.all([retrieve(c, r.owner_id, { ...ask, words: rep.errorText ?? r.name, fromLog: true, fingerprint: rep.signature, monitorId: r.mon }), recall(c, r.owner_id, { text: rep.errorText ?? r.name, fromLog: true, signature: rep.signature, not: r.id }, 2)]);
  const items: EvidenceItem[] = [{ id: 'log-1', kind: 'excerpt', text: part(focus).slice(0, 480), at: endOf(r) }, { id: 'run-1', kind: 'workflow', text: `${r.name} run ${r.external_id} on ${r.branch ?? 'an unknown branch'} ended as ${r.conclusion}${stage ? ` in stage ${stage}` : ''}${log.step ? `, step ${log.step}` : ''}.`, at: endOf(r) }, ...rel.map((x, i): EvidenceItem => ({ id: `rel-${i + 1}`, kind: x.kind === 'deployment' ? 'deployment' : 'check', text: `${x.title}. ${x.reasons.join(', ')}.`, at: x.at })), ...docs.slice(0, 2).map((d, i): EvidenceItem => ({ id: `doc-${i + 1}`, kind: 'knowledge', text: `Runbook “${d.title}”: ${d.excerpt.replace(/\s+/g, ' ').slice(0, 330)}`, at: d.updatedAt })), ...past.map((m, i): EvidenceItem => ({ id: `past-${i + 1}`, kind: 'knowledge', text: `Earlier failure “${m.title}”${m.resolved ? ', later fixed' : ''}: ${m.excerpt.replace(/\s+/g, ' ').slice(0, 220)}`, at: Date.parse(m.at) }))];
  const rules = pipelineDiagnosis({ name: r.name, provider: r.provider, stage, step: log.step, errorText: rep.errorText, findings: rep.findings, kind: kind && kind.sure ? { label: kind.label, probability: kind.probability, checks: KINDS[kind.kind].checks } : null, locations: locations.filter((l) => l.confirmed !== 'not_found').map((l) => ({ path: l.path, line: l.line, confirmed: l.confirmed === 'confirmed' })), items, contributors: rel.map((_, i) => `rel-${i + 1}`) });
  const snap: Snapshot = { version: 1, service: r.name, fingerprint: rep.signature ?? 'pipeline', severity: 'critical', lifecycle: 'failed', items, fallback: rules }, opt = useAi && (await aiOptIn(c, r.owner_id)), ai = useAi ? await infer(c, r.owner_id, opt, snap) : { result: null, reason: null }, result = ai.result ?? rules, { excerpt, ...kept } = rep, report: Report = { ...kept, locations, kind };
  const prev = await one<{ conclusion: string | null }>(c.db, "SELECT conclusion FROM pipeline_runs WHERE owner_id=? AND provider=? AND source=? AND name=? AND branch IS ? AND id<>? AND status='completed' AND observed_at<? ORDER BY observed_at DESC LIMIT 1", r.owner_id, r.provider, r.source, r.name, r.branch, r.id, r.observed_at);
  await c.db.batch([
    c.db.prepare('INSERT INTO analyses (id,owner_id,run_id,attempt,stage,step,signature,error_text,excerpt,excerpt_start,error_line,total_lines,partial,redactions,report,engine,fallback_reason,result,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (run_id,attempt) DO UPDATE SET stage=excluded.stage, step=excluded.step, signature=excluded.signature, error_text=excluded.error_text, excerpt=excluded.excerpt, excerpt_start=excluded.excerpt_start, error_line=excluded.error_line, total_lines=excluded.total_lines, partial=excluded.partial, redactions=excluded.redactions, report=excluded.report, engine=excluded.engine, fallback_reason=excluded.fallback_reason, result=excluded.result, created_at=excluded.created_at').bind(newId(), r.owner_id, r.id, r.attempt, stage, log.step, rep.signature, rep.errorText, excerpt, rep.excerptStart, rep.errorLine, rep.totalLines, log.partial ? 1 : 0, rep.redactions, JSON.stringify(report), ai.result ? 'ai' : 'rules', ai.reason, JSON.stringify(result), c.now),
    c.db.prepare("UPDATE pipeline_runs SET log_state='ready', log_detail=NULL WHERE id=?").bind(r.id),
    ...remember(c, r.owner_id, { kind: 'pipeline', refId: r.id, title: `${r.name} failed${stage ? ` in ${stage}` : ''}`, text: `${rep.errorText ?? ''} ${rep.findings.map((f) => f.title).join('. ')} ${locations[0]?.path ?? ''}`.trim(), signature: rep.signature, monitorId: r.mon, resolved: false, at: endOf(r) }),
    // One alert when a pipeline starts failing, not one for every failed run.
    ...(isFailed(prev?.conclusion ?? null) ? [] : [c.db.prepare("INSERT INTO outbox (id,owner_id,event_id,channel_id,event_type,next_at,state,created_at,updated_at) SELECT lower(hex(randomblob(16))),owner_id,?,id,'pipeline_failed',?,'pending',?,? FROM channels WHERE owner_id=? AND state='active' ON CONFLICT (event_id,channel_id) DO NOTHING").bind(`pipeline:${r.id}`, c.now, c.now, c.now, r.owner_id)]),
  ]);
}
/** Reads job results and the failed job's log from GitHub, then analyses them. */
export async function fetchAndAnalyse(c: Ctx, r: RunRow, useAi: boolean): Promise<string | null> {
  const code = await codeAccess(c, r.owner_id, r.repo_ref, { metadata: 'read', contents: 'read', actions: 'read' }); if (!code) return 'The GitHub connection for this repository is missing or was removed.';
  const jobs = (await gh<{ jobs: GhJob[] }>(c, `/repos/${code.repo}/actions/runs/${r.external_id}/jobs?filter=latest&per_page=40`, code.token)).data.jobs, save = saveJobs(c, r.owner_id, r.id, r.attempt, jobs.map((j) => ({ id: String(j.id), name: j.name, status: j.status, conclusion: j.conclusion, startedAt: time(j.started_at), finishedAt: time(j.completed_at), steps: j.steps ?? [] })));
  if (save.length) await c.db.batch(save); const bad = jobs.find((j) => isFailed(j.conclusion)); if (!bad) return 'GitHub reports no failed job for this run.';
  const log = await jobLog(c, code.token, code.repo, String(bad.id)); if (!log.text.trim()) return 'GitHub returned an empty log.';
  await storeAnalysis(c, r, { ...log, stage: bad.name.slice(0, 200), step: bad.steps?.find((s) => isFailed(s.conclusion))?.name.slice(0, 120) ?? null }, useAi, code); return null;
}
export const why = (e: ProviderError) => (e.status === 404 || e.status === 410 ? 'GitHub no longer has this log.' : e.status === 403 ? 'The GitHub App may not read Actions logs for this repository.' : e.status === 413 ? 'The log is larger than 20 MB.' : 'GitHub did not answer.');
/** One run per minute keeps the scheduler inside its CPU and request limits. */
export async function analysePending(c: Ctx, limit = 1) {
  for (const r of await all<RunRow>(c.db, `${RUN} WHERE p.log_state='pending' AND p.provider='github' ORDER BY p.log_tries, p.observed_at DESC LIMIT ?`, limit)) {
    let detail: string | null, retry = false; try { detail = await fetchAndAnalyse(c, r, false); } catch (e) { if (!(e instanceof ProviderError)) throw e; detail = why(e); retry = e.ambiguous || e.status === 404; }
    if (detail) await run(c.db, "UPDATE pipeline_runs SET log_state=?, log_detail=?, log_tries=log_tries+1 WHERE id=?", retry && r.log_tries < 3 ? 'pending' : 'unavailable', detail, r.id);
  }
}
/** Adds resolved incidents to the searchable history. */
export async function rememberIncidents(c: Ctx) {
  for (const i of await all<{ id: string; owner_id: string; monitor_id: string; name: string; summary: string; cause: string | null; fingerprint: string; confirmed_at: number }>(c.db, "SELECT i.id, i.owner_id, i.monitor_id, m.name, i.summary, i.cause, i.fingerprint, i.confirmed_at FROM incidents i JOIN monitors m ON m.id=i.monitor_id LEFT JOIN memories x ON x.kind='incident' AND x.ref_id=i.id WHERE i.lifecycle='resolved' AND i.confirmed_at IS NOT NULL AND x.id IS NULL ORDER BY i.confirmed_at DESC LIMIT 5"))
    await c.db.batch(remember(c, i.owner_id, { kind: 'incident', refId: i.id, title: `${i.name} incident`, text: `${i.summary}${i.cause ? ` Confirmed cause: ${i.cause}` : ''}`, signature: i.fingerprint, monitorId: i.monitor_id, resolved: true, at: i.confirmed_at }));
}

/* Recovery */
export async function recovery(c: Ctx, r: RunRow) {
  const since = endOf(r), checks: RecoveryCheck[] = [], branch = r.branch ?? 'this branch';
  const later = await one<{ conclusion: string | null; external_id: string; attempt: number }>(c.db, "SELECT conclusion, external_id, attempt FROM pipeline_runs WHERE owner_id=? AND provider=? AND source=? AND name=? AND branch IS ? AND status='completed' AND observed_at>=? ORDER BY observed_at DESC LIMIT 1", r.owner_id, r.provider, r.source, r.name, r.branch, r.observed_at), failedAttempt = (await analysisOf(c, r))?.attempt ?? r.attempt, fresh = later && (later.external_id !== r.external_id || later.attempt > failedAttempt || !isFailed(later.conclusion));
  checks.push({ key: 'pipeline', label: 'Pipeline', state: !fresh ? 'pending' : later.conclusion === 'success' ? 'passed' : isFailed(later.conclusion) ? 'failed' : 'pending', detail: !fresh ? `No newer finished run on ${branch}.` : `Run ${later.external_id} on ${branch} ended as ${later.conclusion}.` });
  if (r.mon) {
    const k = await all<{ result: string }>(c.db, "SELECT result FROM checks WHERE monitor_id=? AND kind='scheduled' AND slot>? ORDER BY slot DESC LIMIT 2", r.mon, since), ok = k.filter((x) => x.result === 'ok').length;
    checks.push({ key: 'service', label: r.service ?? 'Service', state: k.some((x) => x.result === 'fail') ? 'failed' : ok === 2 ? 'passed' : 'pending', detail: k.length < 2 ? 'Waiting for two scheduled checks after the failure.' : `${ok} of the last 2 scheduled checks passed.` });
    const [x, al] = await Promise.all([all<{ name: string; bad_since: number | null }>(c.db, "SELECT x.name, x.bad_since FROM containers x JOIN links l ON l.owner_id=x.owner_id AND l.kind='container' AND l.key=x.name JOIN connectors k ON k.id=x.connector_id AND k.last_seen_at>? WHERE x.owner_id=? AND l.monitor_id=? LIMIT 10", c.now - 15 * MINUTE, r.owner_id, r.mon), all<{ name: string; state: string }>(c.db, "SELECT x.name, x.state FROM alerts x JOIN links l ON l.owner_id=x.owner_id AND l.kind='alert' AND l.key=x.name WHERE x.owner_id=? AND l.monitor_id=? AND x.starts_at>? ORDER BY x.starts_at DESC LIMIT 10", r.owner_id, r.mon, since - DAY)]);
    checks.push({ key: 'container', label: 'Containers', state: !x.length ? 'unavailable' : x.some((y) => y.bad_since) ? 'failed' : 'passed', detail: x.length ? `${x.filter((y) => !y.bad_since).length} of ${x.length} linked containers are running normally.` : 'No container with a recent report is linked to this service.' }, { key: 'alerts', label: 'Grafana alerts', state: !al.length ? 'unavailable' : al.some((y) => y.state === 'firing') ? 'failed' : 'passed', detail: al.length ? `${al.filter((y) => y.state === 'firing').length} linked alerts are firing.` : 'No linked alert fired around this failure.' });
  } else checks.push({ key: 'service', label: 'Service', state: 'unavailable', detail: 'This pipeline is not linked to a monitored service.' });
  return { ...recoveryVerdict(checks), checks };
}
export interface JobRow { external_id: string; name: string; status: string; conclusion: string | null; started_at: number | null; finished_at: number | null; steps: string }
export async function detailParts(c: Ctx, r: RunRow): Promise<Pick<RunDetail, 'run' | 'jobs' | 'analysis' | 'related' | 'similar' | 'recovery'>> {
  const a = await analysisOf(c, r), wasBad = isFailed(r.conclusion) || !!a;
  const [jobs, rel, sim, rec] = await Promise.all([all<JobRow>(c.db, 'SELECT * FROM pipeline_jobs WHERE run_id=? AND attempt=(SELECT MAX(attempt) FROM pipeline_jobs WHERE run_id=?) ORDER BY position LIMIT 40', r.id, r.id), relatedTo(c, r.owner_id, runSignal(r)), a ? recall(c, r.owner_id, { text: `${a.error_text ?? ''} ${r.name}`, signature: a.signature, not: r.id }) : [], wasBad ? recovery(c, r) : null]);
  return { run: runDto(r), jobs: jobs.map((j) => ({ id: j.external_id, name: j.name, status: j.status, conclusion: j.conclusion, startedAt: isoN(j.started_at), durationSeconds: j.started_at && j.finished_at ? Math.max(0, Math.round((j.finished_at - j.started_at) / 1000)) : null, steps: JSON.parse(j.steps) as JobIn['steps'] })), analysis: a && analysisDto(a, r), related: rel.map(relatedDto), similar: sim, recovery: rec };
}
/** Reads the stored part of the log again, this time with the language model and today's runbooks and history. */
export async function explain(c: Ctx, r: RunRow): Promise<boolean> {
  const a = await analysisOf(c, r); if (!a) return false; await storeAnalysis(c, r, { text: a.excerpt, partial: !!a.partial, stage: a.stage, step: a.step, again: { before: a.excerpt_start - 1, total: a.total_lines, redactions: a.redactions } }, true); return true;
}
/** Explains the newest failure of an owner who agreed to AI, once. Runs from the scheduler, so nobody has to ask. */
export async function explainPending(c: Ctx) {
  if (!aiReady(c.env)) return; const r = await one<RunRow>(c.db, `${RUN} JOIN analyses z ON z.run_id=p.id AND z.engine='rules' AND z.fallback_reason IS NULL AND z.created_at>? JOIN users u ON u.id=p.owner_id AND u.ai_opt_in=1 AND u.consent_version=? AND u.deleted_at IS NULL WHERE p.log_state='ready' ORDER BY z.created_at DESC LIMIT 1`, c.now - HOUR, AI_CONSENT); if (r) await explain(c, r);
}
export async function analyseNow(c: Ctx, r: RunRow) {
  if (!isFailed(r.conclusion)) throw new HttpError(409, 'conflict', 'Only a failed run can be analysed.');
  if (r.provider === 'jenkins') { if (!(await explain(c, r))) throw new HttpError(409, 'conflict', 'The connector has not sent a log for this build. It sends the log of each new failure.'); return; }
  try { const no = await fetchAndAnalyse(c, r, true); if (no) { await run(c.db, "UPDATE pipeline_runs SET log_state='unavailable', log_detail=? WHERE id=?", no, r.id); throw new HttpError(409, 'conflict', no); } }
  catch (e) { if (e instanceof ProviderError) throw new HttpError(503, 'dependency_unavailable', `${why(e)} Nothing was changed.`); throw e; }
}
