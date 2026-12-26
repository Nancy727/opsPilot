import { allows, APPROVAL_TTL, MINUTE, retryEligibility, type ActionState } from '@opspilot/domain';
import type { PipelineAction } from '@opspilot/contracts';
import type { Ctx } from './env';
import { allowlist, gh, installationToken, ProviderError, requireApp, runFacts } from './github';
import { isFailed, runRow, type RunRow } from './pipelines';
import { level } from './quota';
import { all, audit, conflict, HttpError, iso, isUnique, newId, notFound, one, random, run, sha256 } from './util';
/** Controlled reruns. Each needs a recent sign-in, a one-time approval and an unchanged run, and is sent at most once. */
export interface PRow { id: string; owner_id: string; run_id: string; kind: 'github.rerun_failed_jobs' | 'jenkins.rebuild'; external_id: string; attempt: number; sha: string | null; expires_at: number; state: ActionState; detail: string | null; polls: number; history: string; version: number }
const IMPACT = { 'github.rerun_failed_jobs': 'GitHub runs the failed jobs of this reviewed workflow again. OpsPilot allows only workflows the operator has reviewed.', 'jenkins.rebuild': 'Jenkins starts a new build of this job with its default parameters. If the job deploys, the build deploys. The connector sends it only if you listed the job under allowRebuild.' } as const;
export const pDto = (a: PRow, now: number): PipelineAction => ({ id: a.id, runId: a.run_id, kind: a.kind, state: a.state === 'proposed' && a.expires_at <= now ? 'expired' : a.state, detail: a.detail, impact: IMPACT[a.kind], expiresAt: iso(a.expires_at), version: a.version, history: (JSON.parse(a.history) as { state: ActionState; at: number }[]).map((h) => ({ state: h.state, at: iso(h.at) })) });
const get = async (c: Ctx, owner: string, id: string) => { const a = await one<PRow>(c.db, 'SELECT * FROM pipeline_actions WHERE id=? AND owner_id=?', id, owner); if (!a) throw notFound(); return a; };
export const pMove = (c: Ctx, id: string, from: ActionState[], to: ActionState, detail: string | null, pollAt: number | null) => c.db.prepare(`UPDATE pipeline_actions SET state=?, detail=COALESCE(?,detail), next_poll_at=?, version=version+1, updated_at=?, history=json_insert(history,'$[#]',json_object('state',?,'at',?)) WHERE id=? AND state IN (${from.map(() => '?').join(',')})`).bind(to, detail, pollAt, c.now, to, c.now, id, ...from);
interface Repo { external_id: string; repo_id: string; full_name: string }
const retryRepo = (c: Ctx, r: RunRow) => one<Repo>(c.db, "SELECT i.external_id, r2.repo_id, r2.full_name FROM repositories r JOIN repositories r2 ON r2.repo_id=r.repo_id AND r2.owner_id=r.owner_id JOIN integrations i ON i.id=r2.integration_id AND i.provider='github_retry' AND i.revoked_at IS NULL WHERE r.id=? AND r.owner_id=? LIMIT 1", r.repo_ref, r.owner_id);
/** Why a rerun is not offered, or null. This is a cheap check; the provider is asked again before anything is sent. */
export async function rerunBlock(c: Ctx, r: RunRow): Promise<string | null> {
  if (!isFailed(r.conclusion)) return 'Only a failed run can be run again.';
  if (c.env.ACTIONS_ENABLED !== 'true') return 'The operator has turned off reruns.';
  if (r.provider === 'github') return !(await retryRepo(c, r)) ? 'Connect “GitHub retries” for this repository first.' : !allowlist(c).some((a) => a.repo.toLowerCase() === r.source.toLowerCase()) ? 'The operator has not reviewed a workflow in this repository for reruns.' : null;
  const k = await one<{ last_seen_at: number | null; sources: string }>(c.db, 'SELECT last_seen_at, sources FROM connectors WHERE id=? AND revoked_at IS NULL', r.connector_id);
  return !k?.last_seen_at || k.last_seen_at < c.now - 15 * MINUTE ? 'The local connector is not online.' : (JSON.parse(k.sources) as { kind: string; state: string }[]).some((s) => s.kind === 'jenkins' && s.state === 'ok') ? null : 'The connector cannot reach Jenkins.';
}
async function facts(c: Ctx, r: RunRow, write: boolean) {
  requireApp(c, 'github_retry'); const repo = await retryRepo(c, r); if (!repo) throw new HttpError(403, 'forbidden', 'This repository has not granted the separate retry permission.');
  const token = await installationToken(c, 'github_retry', repo.external_id, [repo.repo_id], write ? undefined : { metadata: 'read', contents: 'read', actions: 'read' }), f = await runFacts(c, token, repo.full_name, r.external_id); return { token, repo, f, no: retryEligibility(f.facts, allowlist(c)) };
}
export async function proposeRerun(c: Ctx, owner: string, id: string) {
  const r = await runRow(c, owner, id), no = await rerunBlock(c, r); if (no) throw conflict(no); if (!allows(await level(c)).manualProbe) throw new HttpError(429, 'quota_exceeded', 'Reruns are paused to protect the free allowance.');
  let attempt = r.attempt, sha = r.sha;
  if (r.provider === 'github') { let f: Awaited<ReturnType<typeof facts>>; try { f = await facts(c, r, false); } catch (e) { if (e instanceof ProviderError) throw new HttpError(503, 'dependency_unavailable', 'GitHub could not confirm this run. Nothing was changed.'); throw e; } if (f.no.length) throw new HttpError(403, 'forbidden', `This run cannot be rerun here. ${f.no.join(' ')} Review it in GitHub.`); attempt = f.f.attempt; sha = f.f.facts.headSha; }
  const aid = newId(), token = random(32), kind = r.provider === 'github' ? 'github.rerun_failed_jobs' : 'jenkins.rebuild';
  await c.db.batch([c.db.prepare("UPDATE pipeline_actions SET state='expired', version=version+1, updated_at=? WHERE run_id=? AND state='proposed'").bind(c.now, r.id), c.db.prepare("INSERT INTO pipeline_actions (id,owner_id,run_id,kind,external_id,attempt,sha,approval_hash,expires_at,state,history,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,'proposed',?,?,?)").bind(aid, owner, r.id, kind, r.external_id, attempt, sha, await sha256(token), c.now + APPROVAL_TTL, JSON.stringify([{ state: 'proposed', at: c.now }]), c.now, c.now), audit(c.db, owner, owner, 'pipeline.propose', aid, 'ok', c.now)]);
  return { action: pDto(await get(c, owner, aid), c.now), approvalToken: token };
}
export async function approveRerun(c: Ctx, owner: string, id: string, token: string, version: number) {
  const a = await get(c, owner, id), r = await runRow(c, owner, a.run_id), no = await rerunBlock(c, r); if (no) throw conflict(no);
  let won = 0; try { won = await run(c.db, "UPDATE pipeline_actions SET state='approved', version=version+1, updated_at=?, next_poll_at=?, history=json_insert(history,'$[#]',json_object('state','approved','at',?)) WHERE id=? AND owner_id=? AND state='proposed' AND version=? AND approval_hash=? AND expires_at>? AND attempt=(SELECT attempt FROM pipeline_runs WHERE id=run_id)", c.now, c.now + 15 * MINUTE, c.now, id, owner, version, await sha256(token), c.now); } catch (e) { if (isUnique(e)) throw conflict('This run was already sent for a rerun.'); throw e; }
  if (!won) throw conflict('This approval expired, was already used or no longer matches the run.');
  if (a.kind === 'jenkins.rebuild') { await c.db.batch([c.db.prepare("UPDATE pipeline_actions SET detail='Waiting for the connector to collect it.' WHERE id=?").bind(id), audit(c.db, owner, owner, 'pipeline.approve', id, 'queued', c.now)]); return pDto(await get(c, owner, id), c.now); }
  const cancel = async (why: string) => { await c.db.batch([pMove(c, id, ['approved'], 'cancelled', why, null), audit(c.db, owner, owner, 'pipeline.approve', id, 'cancelled', c.now)]); throw conflict(`Nothing was sent. ${why}`); };
  let f: Awaited<ReturnType<typeof facts>>; try { f = await facts(c, r, true); } catch (e) { if (e instanceof ProviderError || e instanceof HttpError) return cancel('GitHub could not confirm the run immediately before the rerun.'); throw e; }
  if (f.f.facts.headSha !== a.sha || f.f.attempt !== a.attempt) f.no.unshift('The run changed after it was proposed.'); if (f.no.length) return cancel(f.no.join(' '));
  await pMove(c, id, ['approved'], 'executing', null, c.now + 2 * MINUTE).run(); let to: ActionState = 'accepted', detail = 'GitHub accepted the request.';
  try { await gh(c, `/repos/${f.repo.full_name}/actions/runs/${a.external_id}/rerun-failed-jobs`, f.token, { method: 'POST' }); } catch (e) { if (!(e instanceof ProviderError)) throw e; to = e.ambiguous ? 'unknown' : 'failed'; detail = e.ambiguous ? 'GitHub did not confirm the request. It will be checked, never sent again.' : `GitHub refused the request (HTTP ${e.status}).`; }
  await c.db.batch([pMove(c, id, ['executing'], to, detail, to === 'failed' ? null : c.now + 2 * MINUTE), audit(c.db, owner, owner, 'pipeline.rerun', id, to, c.now)]); return pDto(await get(c, owner, id), c.now);
}
export async function declineRerun(c: Ctx, owner: string, id: string, version: number) { await get(c, owner, id); const n = await c.db.prepare("UPDATE pipeline_actions SET state='declined', version=version+1, updated_at=? WHERE id=? AND state='proposed' AND version=?").bind(c.now, id, version).run(); if (!n.meta.changes) throw conflict('This rerun can no longer be declined.'); return pDto(await get(c, owner, id), c.now); }
export const done = (c: Ctx, a: Pick<PRow, 'id' | 'owner_id'>, conclusion: string | null) => [pMove(c, a.id, ['executing', 'accepted', 'unknown'], conclusion === 'success' ? 'succeeded' : 'failed', conclusion === 'success' ? 'The pipeline passed. Recovery is checked separately below.' : `The pipeline finished as ${conclusion ?? 'unknown'}.`, null), audit(c.db, a.owner_id, 'provider', 'pipeline.reconcile', a.id, conclusion ?? 'unknown', c.now)];
/** Settles reruns whose newer attempt or build has been reported. */
export async function settleReruns(c: Ctx, owner: string, provider: 'github' | 'jenkins', source: string, externalId: string, attempt: number, conclusion: string | null) {
  const open = await all<PRow>(c.db, `SELECT a.* FROM pipeline_actions a JOIN pipeline_runs p ON p.id=a.run_id WHERE a.owner_id=? AND p.provider=? AND p.source=? AND a.state IN ('executing','accepted','unknown') AND ${provider === 'github' ? 'a.external_id=? AND a.attempt<?' : 'CAST(a.external_id AS INTEGER)<CAST(? AS INTEGER) AND ?>0'}`, owner, provider, source, externalId, attempt); return open.flatMap((a) => done(c, a, conclusion));
}
export async function reconcileReruns(c: Ctx) {
  for (const a of await all<PRow>(c.db, "SELECT * FROM pipeline_actions WHERE state IN ('approved','executing','accepted','unknown') AND next_poll_at<=? ORDER BY next_poll_at LIMIT 2", c.now)) {
    if (a.state === 'approved') { await pMove(c, a.id, ['approved'], 'cancelled', a.kind === 'jenkins.rebuild' ? 'The connector did not collect it within 15 minutes. Nothing was sent.' : 'The request was interrupted before anything was sent.', null).run(); continue; }
    if (a.polls >= 12) { await pMove(c, a.id, ['executing', 'accepted', 'unknown'], 'unknown', 'The final result could not be confirmed. Check the provider.', null).run(); continue; }
    if (a.kind === 'github.rerun_failed_jobs') try { const r = await runRow(c, a.owner_id, a.run_id), f = await facts(c, r, false); if (f.f.attempt > a.attempt && f.f.facts.status === 'completed') { await c.db.batch(done(c, a, f.f.facts.conclusion)); continue; } } catch (e) { if (!(e instanceof ProviderError || e instanceof HttpError)) throw e; }
    await run(c.db, 'UPDATE pipeline_actions SET polls=polls+1, next_poll_at=?, updated_at=? WHERE id=?', c.now + Math.min(30, 2 ** (a.polls + 1)) * MINUTE, c.now, a.id);
  }
}
