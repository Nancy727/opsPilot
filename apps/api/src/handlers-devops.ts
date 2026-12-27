import type { RunDetail } from '@opspilot/contracts';
import { command, compare, pipelines } from './command';
import { alerts, conDto, connectorRows, containers, createConnector, metrics, receiveGrafana, receivePush } from './connectors';
import { ask, conversations, forget } from './copilot';
import { incidentRow, monitorRow } from './dto';
import { dismiss, fixBlock, fixesFor, openFixes, openPr, prBlock, prepare, suggest } from './fixes';
import { analyseNow, detailParts, isFailed, relatedDto, relatedTo, RUN, runDto, runRow, type RunRow } from './pipelines';
import { recall } from './search';
import { explainPublic } from './try';
import { approveRerun, declineRerun, pDto, proposeRerun, rerunBlock, type PRow } from './reruns';
import { handlers, paged, type H } from './router';
import { all, audit, HttpError, notFound, one, paginate, readCursor, run } from './util';
async function detail(c: H, id: string): Promise<RunDetail> {
  const r = await runRow(c, c.owner, id), [d, fixes, acts, rerun, pr] = await Promise.all([detailParts(c, r), fixesFor(c, r.id), all<PRow>(c.db, 'SELECT * FROM pipeline_actions WHERE run_id=? ORDER BY created_at DESC LIMIT 5', r.id), rerunBlock(c, r), prBlock(c, c.owner, r.repo_id)]), fix = fixBlock(r, !!d.analysis);
  return { ...d, fixes, actions: acts.map((a) => pDto(a, c.now)), can: { analyse: isFailed(r.conclusion) && (r.provider === 'github' || !!d.analysis), fix: !fix, openPr: !pr, rerun: !rerun, why: { fix, openPr: pr, rerun } } };
}
interface LinkRow { kind: 'jenkins' | 'container' | 'metric' | 'alert'; key: string; monitor_id: string | null; repo_ref: string | null }
const linkDto = (l: LinkRow) => ({ kind: l.kind, key: l.key, monitorId: l.monitor_id, repositoryId: l.repo_ref });
export const devopsHandlers = handlers({
  'GET /command': (c) => command(c, c.owner),
  'GET /pipelines': (c) => pipelines(c, c.owner),
  'GET /pipeline-runs': async (c) => {
    const q = c.query, [t, id] = readCursor(q.cursor), w = ['p.owner_id=?', '(p.observed_at<? OR (p.observed_at=? AND p.id<?))'], a: (string | number)[] = [c.owner, t, t, id];
    if (q.provider) { w.push('p.provider=?'); a.push(q.provider); } if (q.source) { w.push('p.source=?'); a.push(q.source); } if (q.state) w.push(q.state === 'failed' ? "p.conclusion IN ('failure','timed_out','unstable','startup_failure')" : q.state === 'passed' ? "p.conclusion='success'" : "p.status<>'completed'");
    const p = paginate(await all<RunRow>(c.db, `${RUN} WHERE ${w.join(' AND ')} ORDER BY p.observed_at DESC, p.id DESC LIMIT ?`, ...a, q.limit + 1), q.limit, (r) => [r.observed_at, r.id]); return paged(p.items.map(runDto), p.next);
  },
  'GET /pipeline-runs/:id': (c) => detail(c, c.params.id),
  'POST /pipeline-runs/:id/analyse': async (c) => { await analyseNow(c, await runRow(c, c.owner, c.params.id)); return detail(c, c.params.id); },
  'POST /pipeline-runs/:id/fixes': (c) => suggest(c, c.owner, c.params.id),
  'POST /pipeline-runs/:id/reruns': (c) => proposeRerun(c, c.owner, c.params.id),
  'POST /pipeline-actions/:id/approve': (c) => approveRerun(c, c.owner, c.params.id, c.body.approvalToken, c.body.version),
  'POST /pipeline-actions/:id/decline': (c) => declineRerun(c, c.owner, c.params.id, c.body.version),
  'GET /fixes': (c) => openFixes(c, c.owner),
  'POST /fixes/:id/prepare': (c) => prepare(c, c.owner, c.params.id, c.body.version),
  'POST /fixes/:id/approve': (c) => openPr(c, c.owner, c.params.id, c.body.approvalToken, c.body.version),
  'POST /fixes/:id/dismiss': (c) => dismiss(c, c.owner, c.params.id, c.body.version),
  'GET /connectors': async (c) => (await connectorRows(c, c.owner)).map((k) => conDto(k, c.now)),
  'POST /connectors': (c) => createConnector(c, c.body.kind, c.body.name),
  'DELETE /connectors/:id': async (c) => {
    if (!(await one(c.db, 'SELECT 1 AS x FROM connectors WHERE id=? AND owner_id=? AND revoked_at IS NULL', c.params.id, c.owner))) throw notFound();
    // Deleting the row removes the token and, through foreign keys, everything it reported.
    await c.db.batch([c.db.prepare('DELETE FROM connectors WHERE id=? AND owner_id=?').bind(c.params.id, c.owner), audit(c.db, c.owner, c.owner, 'connector.revoke', c.params.id, 'ok', c.now)]); return null;
  },
  'GET /links': async (c) => (await all<LinkRow>(c.db, 'SELECT kind, key, monitor_id, repo_ref FROM links WHERE owner_id=? LIMIT 200', c.owner)).map(linkDto),
  'PUT /links': async (c) => {
    const b = c.body; if (b.monitorId) await monitorRow(c, c.owner, b.monitorId); if (b.repositoryId && (b.kind !== 'jenkins' || !(await one(c.db, "SELECT 1 AS x FROM repositories r JOIN integrations i ON i.id=r.integration_id AND i.provider='github' AND i.revoked_at IS NULL WHERE r.id=? AND r.owner_id=?", b.repositoryId, c.owner)))) throw notFound();
    if (!b.monitorId && !b.repositoryId) await run(c.db, 'DELETE FROM links WHERE owner_id=? AND kind=? AND key=?', c.owner, b.kind, b.key);
    else if (!(await run(c.db, 'INSERT INTO links (owner_id,kind,key,monitor_id,repo_ref) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM links WHERE owner_id=?)<100 ON CONFLICT (owner_id,kind,key) DO UPDATE SET monitor_id=excluded.monitor_id, repo_ref=excluded.repo_ref', c.owner, b.kind, b.key, b.monitorId, b.repositoryId, c.owner))) throw new HttpError(429, 'quota_exceeded', 'The limit is 100 links.');
    return { kind: b.kind, key: b.key, monitorId: b.monitorId, repositoryId: b.repositoryId };
  },
  'GET /containers': (c) => containers(c, c.owner),
  'GET /metrics': (c) => metrics(c, c.owner),
  'GET /alerts': (c) => alerts(c, c.owner),
  'GET /incidents/:id/related': async (c) => { const i = await incidentRow(c, c.owner, c.params.id); return (await relatedTo(c, c.owner, { id: i.id, kind: 'incident', at: i.first_bad_at, title: i.summary, monitorId: i.monitor_id, repo: null, sha: null, severity: i.severity, link: '' })).map(relatedDto); },
  'GET /deployments/:id/compare': (c) => compare(c, c.owner, c.params.id),
  'GET /history': (c) => recall(c, c.owner, { text: c.query.query }, 10),
  'GET /copilot': (c) => conversations(c, c.owner),
  'POST /copilot': (c) => ask(c, c.owner, c.body),
  'DELETE /copilot/:id': (c) => forget(c, c.owner, c.params.id),
  'POST /public/explain': (c) => explainPublic(c, c.body.text),
  'POST /hooks/connector': receivePush,
  'POST /hooks/grafana': receiveGrafana,
});
