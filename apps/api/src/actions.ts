import { allows, APPROVAL_TTL, MINUTE, retryEligibility, type ActionState } from '@opspilot/domain';
import type { Ctx } from './env';
import { allowlist, gh, installationToken, ProviderError, requireApp, runFacts } from './github';
import { insertEvent, type IncidentRow } from './monitoring';
import { level } from './quota';
import { all, audit, conflict, HttpError, iso, isUnique, newId, notFound, one, random, run, sha256 } from './util';
export interface ActionRow { id: string; owner_id: string; incident_id: string; integration_id: string; repo_id: string; repo: string; run_id: string; run_attempt: number; sha: string; workflow: string; approval_hash: string; snapshot_version: number; expires_at: number; state: ActionState; history: string; provider_result: string | null; polls: number; version: number }
export const actionDto = (a: ActionRow, now: number) => ({
  id: a.id, incidentId: a.incident_id, kind: 'github.rerun_failed_jobs' as const, repo: a.repo, runId: a.run_id, sha: a.sha, workflow: a.workflow, state: a.state === 'proposed' && a.expires_at <= now ? ('expired' as const) : a.state, snapshotVersion: a.snapshot_version,
  permissions: ['Actions: write, for this repository only'], impact: 'GitHub runs the failed jobs of this reviewed diagnostic workflow again. It does not deploy or change your service.', undo: 'There is no automatic undo. You can cancel the run in GitHub.', expiresAt: iso(a.expires_at), version: a.version, providerResult: a.provider_result,
  history: (JSON.parse(a.history) as { state: ActionState; at: number }[]).map((h) => ({ state: h.state, at: iso(h.at) })), reviewUrl: `https://github.com/${a.repo}/actions/runs/${a.run_id}`,
});
export const getAction = async (c: Ctx, owner: string, id: string) => { const a = await one<ActionRow>(c.db, 'SELECT * FROM actions WHERE id=? AND owner_id=?', id, owner); if (!a) throw notFound(); return a; };
const move = (c: Ctx, id: string, from: ActionState[], to: ActionState, result: string | null, pollAt: number | null) => c.db.prepare(`UPDATE actions SET state=?, provider_result=COALESCE(?,provider_result), next_poll_at=?, version=version+1, updated_at=?, history=json_insert(history,'$[#]',json_object('state',?,'at',?)) WHERE id=? AND state IN (${from.map(() => '?').join(',')})`).bind(to, result, pollAt, c.now, to, c.now, id, ...from);
interface Repo { integration_id: string; external_id: string; repo_id: string; full_name: string }
const retryRepo = (c: Ctx, owner: string, monitorId: string, runId: string) => one<Repo>(c.db, `SELECT i.id AS integration_id, i.external_id, r2.repo_id, r2.full_name FROM workflow_runs w JOIN repositories r ON r.id=w.repo_ref JOIN repositories r2 ON r2.repo_id=r.repo_id AND r2.owner_id=r.owner_id JOIN integrations i ON i.id=r2.integration_id AND i.provider='github_retry' AND i.revoked_at IS NULL WHERE w.owner_id=? AND w.monitor_id=? AND w.run_id=? LIMIT 1`, owner, monitorId, runId);
const unavailable = (e: unknown) => (e instanceof ProviderError ? new HttpError(503, 'dependency_unavailable', 'GitHub could not confirm this run. Nothing was changed. Try again shortly.') : e);
async function ready(c: Ctx) {
  if (c.env.ACTIONS_ENABLED !== 'true') throw new HttpError(503, 'not_configured', 'The operator has turned off workflow retries.');
  requireApp(c, 'github_retry');
  if (!allows(await level(c)).manualProbe) throw new HttpError(429, 'quota_exceeded', 'Retries are paused to protect the free allowance.');
}
export async function propose(c: Ctx, owner: string, inc: IncidentRow, runId: string) {
  await ready(c);
  if (inc.lifecycle === 'resolved') throw conflict('This incident is already resolved.');
  if (inc.review_required) throw conflict('Review the previous retry before proposing another.');
  const repo = await retryRepo(c, owner, inc.monitor_id, runId);
  if (!repo) throw new HttpError(403, 'forbidden', 'This run is not linked to the incident’s service, or its repository has not granted the separate retry permission.');
  let f: Awaited<ReturnType<typeof runFacts>>;
  try { f = await runFacts(c, await installationToken(c, 'github_retry', repo.external_id, [repo.repo_id], { metadata: 'read', contents: 'read', actions: 'read' }), repo.full_name, runId); } catch (e) { throw unavailable(e); }
  const no = retryEligibility(f.facts, allowlist(c));
  if (no.length) throw new HttpError(403, 'forbidden', `This run cannot be retried here. ${no.join(' ')} Review it in GitHub.`);
  const id = newId(), token = random(32);
  await c.db.batch([
    c.db.prepare("UPDATE actions SET state='expired', version=version+1, updated_at=? WHERE incident_id=? AND state='proposed'").bind(c.now, inc.id),
    c.db.prepare("INSERT INTO actions (id,owner_id,incident_id,integration_id,repo_id,repo,run_id,run_attempt,sha,workflow,approval_hash,snapshot_version,expires_at,state,history,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'proposed',?,?,?)").bind(id, owner, inc.id, repo.integration_id, repo.repo_id, repo.full_name, runId, f.attempt, f.facts.headSha, f.workflow, await sha256(token), inc.snapshot_version, c.now + APPROVAL_TTL, JSON.stringify([{ state: 'proposed', at: c.now }]), c.now, c.now),
    insertEvent(c, owner, inc.id, 'retry_proposed', 'owner', `Retry of failed jobs in ${f.workflow} (run ${runId}) was proposed.`, c.now), audit(c.db, owner, owner, 'action.propose', id, 'ok', c.now),
  ]);
  return { action: actionDto(await getAction(c, owner, id), c.now), approvalToken: token };
}
export async function approve(c: Ctx, owner: string, id: string, token: string, version: number) {
  const a = await getAction(c, owner, id); await ready(c);
  if (a.state === 'proposed' && a.expires_at <= c.now) throw conflict('This approval expired. Create a new proposal.');
  // Single atomic claim. A double click, a replay or a changed proposal loses here.
  let claimed: D1Result[];
  try {
    claimed = await c.db.batch([
      c.db.prepare("UPDATE actions SET state='approved', version=version+1, updated_at=?, history=json_insert(history,'$[#]',json_object('state','approved','at',?)) WHERE id=? AND owner_id=? AND state='proposed' AND version=? AND approval_hash=? AND expires_at>? AND snapshot_version=(SELECT snapshot_version FROM incidents WHERE id=actions.incident_id AND lifecycle<>'resolved' AND review_required=0)").bind(c.now, c.now, id, owner, version, await sha256(token), c.now),
      c.db.prepare("UPDATE incidents SET review_required=1, version=version+1 WHERE id=? AND changes()=1").bind(a.incident_id),
    ]);
  } catch (e) { if (isUnique(e)) throw conflict('A retry of this run was already executed.'); throw e; }
  if (!claimed[0]!.meta.changes) throw conflict('This approval was already used, changed or no longer matches the incident.');
  const cancel = async (why: string) => { await c.db.batch([move(c, id, ['approved'], 'cancelled', why, null), c.db.prepare('UPDATE incidents SET review_required=0 WHERE id=?').bind(a.incident_id), insertEvent(c, owner, a.incident_id, 'retry_cancelled', 'system', `Retry was not sent. ${why}`, c.now), audit(c.db, owner, owner, 'action.approve', id, 'cancelled', c.now)]); throw conflict(`Nothing was sent. ${why}`); };
  const inst = await one<{ external_id: string }>(c.db, "SELECT i.external_id FROM integrations i JOIN repositories r ON r.integration_id=i.id AND r.repo_id=? WHERE i.id=? AND i.owner_id=? AND i.revoked_at IS NULL", a.repo_id, a.integration_id, owner);
  if (!inst) return cancel('The repository permission was removed.');
  let tok: string;
  try {
    tok = await installationToken(c, 'github_retry', inst.external_id, [a.repo_id]);
    const f = await runFacts(c, tok, a.repo, a.run_id), no = retryEligibility(f.facts, allowlist(c));
    if (f.facts.headSha !== a.sha || f.attempt !== a.run_attempt) no.unshift('The run changed after it was proposed.');
    if (no.length) return cancel(no.join(' '));
  } catch (e) { if (e instanceof ProviderError) return cancel('GitHub could not confirm the run immediately before execution.'); throw e; }
  await c.db.batch([move(c, id, ['approved'], 'executing', null, c.now + 2 * MINUTE), audit(c.db, owner, owner, 'action.execute', id, 'started', c.now)]);
  let to: ActionState = 'accepted', result = 'GitHub accepted the request.';
  try { await gh(c, `/repos/${a.repo}/actions/runs/${a.run_id}/rerun-failed-jobs`, tok, { method: 'POST' }); }
  catch (e) { if (!(e instanceof ProviderError)) throw e; if (e.ambiguous) { to = 'unknown'; result = 'GitHub did not confirm the request. It will be checked, never sent again.'; } else { to = 'failed'; result = `GitHub refused the request (HTTP ${e.status}).`; } }
  await c.db.batch([move(c, id, ['executing'], to, result, to === 'failed' ? null : c.now + 2 * MINUTE), insertEvent(c, owner, a.incident_id, `retry_${to}`, 'github', result, c.now), audit(c.db, owner, owner, 'action.execute', id, to, c.now)]);
  return actionDto(await getAction(c, owner, id), c.now);
}
export function settle(c: Ctx, a: ActionRow, conclusion: string | null): D1PreparedStatement[] {
  const to: ActionState = conclusion === 'success' ? 'succeeded' : 'failed', text = to === 'succeeded' ? 'The workflow succeeded. Service recovery still needs two healthy scheduled checks.' : `The workflow finished as ${conclusion ?? 'unknown'}.`;
  return [move(c, a.id, ['executing', 'accepted', 'unknown'], to, text, null), insertEvent(c, a.owner_id, a.incident_id, `retry_${to}`, 'github', text, c.now), audit(c.db, a.owner_id, 'github', 'action.reconcile', a.id, to, c.now)];
}
/** Bounded polling. It reads provider state and never repeats the request. */
export async function reconcile(c: Ctx) {
  const due = await all<ActionRow & { external_id: string; revoked_at: number | null }>(c.db, "SELECT a.*, i.external_id, i.revoked_at FROM actions a JOIN integrations i ON i.id=a.integration_id WHERE a.state IN ('executing','accepted','unknown') AND a.next_poll_at<=? ORDER BY a.next_poll_at LIMIT 2", c.now);
  for (const a of due) {
    if (a.polls >= 12 || a.revoked_at) { await run(c.db, "UPDATE actions SET state='unknown', next_poll_at=NULL, provider_result='The final result could not be confirmed. Check GitHub.', version=version+1, updated_at=? WHERE id=?", c.now, a.id); continue; }
    try {
      const tok = await installationToken(c, 'github_retry', a.external_id, [a.repo_id], { metadata: 'read', actions: 'read' });
      const r = (await gh<{ run_attempt: number; status: string; conclusion: string | null }>(c, `/repos/${a.repo}/actions/runs/${a.run_id}`, tok)).data;
      if (r.run_attempt > a.run_attempt && r.status === 'completed') { await c.db.batch(settle(c, a, r.conclusion)); continue; }
    } catch (e) { if (!(e instanceof ProviderError)) throw e; }
    await run(c.db, 'UPDATE actions SET polls=polls+1, next_poll_at=?, updated_at=? WHERE id=?', c.now + Math.min(30, 2 ** (a.polls + 1)) * MINUTE, c.now, a.id);
  }
}
