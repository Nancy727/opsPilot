import { z } from 'zod';
import { actionState, diagnosis, id, incident, iso, severity as sev } from './schemas';
const nIso = iso.nullable(), nStr = z.string().nullable(), nNum = z.number().nullable();
export const provider = z.enum(['github', 'jenkins']);
export const linkKind = z.enum(['jenkins', 'container', 'metric', 'alert']);
export const signalSeverity = z.enum(['critical', 'warning', 'info']);
export const run = z.strictObject({ id, provider, source: z.string(), name: z.string(), externalId: z.string(), attempt: z.number(), branch: nStr, sha: nStr, status: z.enum(['queued', 'running', 'completed']), conclusion: nStr, url: nStr, monitorId: nStr, service: nStr, repo: nStr, startedAt: nIso, finishedAt: nIso, at: iso, durationSeconds: nNum, logState: z.enum(['none', 'pending', 'ready', 'unavailable']), logDetail: nStr, failedStage: nStr, errorText: nStr });
export const step = z.strictObject({ name: z.string(), conclusion: nStr });
export const job = z.strictObject({ id: z.string(), name: z.string(), status: z.string(), conclusion: nStr, startedAt: nIso, durationSeconds: nNum, steps: z.array(step) });
export const finding = z.strictObject({ signature: z.string(), category: z.string(), title: z.string(), lines: z.array(z.number()), explanation: z.string(), checks: z.array(z.string()), fix: z.string(), verification: z.string() });
export const location = z.strictObject({ path: z.string(), line: z.number(), column: nNum, logLine: z.number(), message: z.string(), confirmed: z.enum(['confirmed', 'not_found', 'unchecked']), url: nStr });
export const analysis = z.strictObject({ attempt: z.number(), stage: nStr, step: nStr, errorText: nStr, errorLine: nNum, excerpt: z.string(), excerptStart: z.number(), totalLines: z.number(), partial: z.boolean(), redactions: z.number(), findings: z.array(finding), kind: z.strictObject({ label: z.string(), probability: z.number(), sure: z.boolean(), because: z.array(z.string()) }).nullable(), locations: z.array(location), engine: z.enum(['rules', 'ai']), fallbackReason: nStr, result: diagnosis.shape.result, createdAt: iso });
/** The public page: one failure, explained by the same model, search and checks as the workspace. */
export const explanation = z.strictObject({ errorText: nStr, kind: z.strictObject({ label: z.string(), probability: z.number(), sure: z.boolean() }).nullable(), location: z.strictObject({ path: z.string(), line: z.number() }).nullable(), redactions: z.number(), runbooks: z.array(z.strictObject({ id: z.string(), title: z.string(), excerpt: z.string(), score: z.number(), meaning: z.number(), cited: z.boolean() })), search: z.enum(['meaning', 'words']), answer: z.string(), engine: z.enum(['rules', 'ai']), note: nStr, model: nStr, milliseconds: z.number() });
export const related = z.strictObject({ id: z.string(), kind: z.enum(['incident', 'pipeline', 'deployment', 'container', 'metric', 'alert']), at: iso, title: z.string(), severity: signalSeverity, link: z.string(), score: z.number(), reasons: z.array(z.string()), order: z.enum(['before', 'after']) });
export const hunk = z.strictObject({ path: z.string(), startLine: z.number(), above: z.array(z.string()), before: z.array(z.string()), after: z.array(z.string()), below: z.array(z.string()) });
export const fix = z.strictObject({ id, runId: id, pipeline: z.string(), engine: z.enum(['rules', 'ai']), title: z.string(), rationale: z.string(), repo: z.string(), branch: z.string(), sha: z.string(), hunks: z.array(hunk), state: z.enum(['draft', 'opening', 'opened', 'failed', 'unknown', 'dismissed']), prUrl: nStr, prNumber: nNum, detail: nStr, version: z.number(), createdAt: iso });
export const pipelineAction = z.strictObject({ id, runId: id, kind: z.enum(['github.rerun_failed_jobs', 'jenkins.rebuild']), state: actionState, detail: nStr, impact: z.string(), expiresAt: iso, version: z.number(), history: z.array(z.strictObject({ state: actionState, at: iso })) });
export const recovery = z.strictObject({ verdict: z.enum(['verified', 'pipeline_only', 'pending', 'failed']), text: z.string(), checks: z.array(z.strictObject({ key: z.enum(['pipeline', 'service', 'container', 'alerts']), label: z.string(), state: z.enum(['passed', 'pending', 'failed', 'unavailable']), detail: z.string() })) });
export const memory = z.strictObject({ id: z.string(), kind: z.enum(['incident', 'pipeline']), title: z.string(), excerpt: z.string(), resolved: z.boolean(), at: iso, link: z.string(), score: z.number(), sameSignature: z.boolean() });
export const runDetail = z.strictObject({ run, jobs: z.array(job), analysis: analysis.nullable(), related: z.array(related), fixes: z.array(fix), actions: z.array(pipelineAction), similar: z.array(memory), recovery: recovery.nullable(), can: z.strictObject({ analyse: z.boolean(), fix: z.boolean(), openPr: z.boolean(), rerun: z.boolean(), why: z.strictObject({ fix: nStr, openPr: nStr, rerun: nStr }) }) });
export const pipelineSummary = z.strictObject({ key: z.string(), provider, source: z.string(), name: z.string(), branch: nStr, service: nStr, latest: run, recent: z.array(z.strictObject({ id, conclusion: nStr, at: iso })), successRate: nNum, medianSeconds: nNum, failing: z.boolean(), failingSince: nIso });
export const connector = z.strictObject({ id, kind: z.enum(['agent', 'grafana']), name: z.string(), state: z.enum(['waiting', 'online', 'stale']), lastSeenAt: nIso, version: nStr, sources: z.array(z.strictObject({ kind: z.enum(['jenkins', 'docker', 'prometheus']), state: z.enum(['ok', 'error']), detail: z.string() })), createdAt: iso });
export const connectorCreated = z.strictObject({ connector, token: z.string(), endpoint: z.string() });
export const container = z.strictObject({ id, name: z.string(), image: z.string(), state: z.string(), health: nStr, restarts: z.number(), exitCode: nNum, oomKilled: z.boolean(), memoryBytes: nNum, memoryLimit: nNum, startedAt: nIso, badSince: nIso, excerpt: nStr, findings: z.array(finding), monitorId: nStr, service: nStr, status: z.enum(['healthy', 'degraded', 'down', 'unknown']), at: iso });
export const metric = z.strictObject({ id, key: z.string(), label: z.string(), query: z.string(), unit: z.string(), warnAbove: nNum, value: nNum, points: z.array(z.strictObject({ at: iso, value: nNum })), breachSince: nIso, monitorId: nStr, service: nStr, stale: z.boolean(), at: iso });
export const alert = z.strictObject({ id, name: z.string(), summary: z.string(), severity: signalSeverity, state: z.enum(['firing', 'resolved']), labels: z.record(z.string(), z.string()), url: nStr, startsAt: iso, endsAt: nIso, monitorId: nStr, service: nStr });
export const comparison = z.strictObject({ deploymentId: id, verdict: z.enum(['regression', 'improved', 'no_change', 'insufficient']), reasons: z.array(z.string()), before: z.strictObject({ checks: z.number(), failed: z.number(), medianMs: nNum }), after: z.strictObject({ checks: z.number(), failed: z.number(), medianMs: nNum }), previous: z.strictObject({ id, sha: z.string(), at: iso }).nullable(), changes: z.strictObject({ commits: z.number(), files: z.array(z.strictObject({ path: z.string(), additions: z.number(), deletions: z.number(), mentioned: z.boolean() })), url: z.string() }).nullable(), changesNote: nStr, related: z.array(related) });
export const command = z.strictObject({
  failures: z.array(z.strictObject({ id: z.string(), kind: z.enum(['incident', 'pipeline', 'container', 'metric', 'alert']), title: z.string(), detail: z.string(), severity: signalSeverity, since: iso, link: z.string(), action: z.string(), service: nStr })),
  pipelines: z.array(pipelineSummary), deployments: z.array(z.strictObject({ id, repo: z.string(), sha: z.string(), environment: z.string(), state: z.string(), service: nStr, at: iso, verdict: z.enum(['regression', 'improved', 'no_change', 'insufficient']), reason: z.string() })),
  fixes: z.array(fix), infrastructure: z.strictObject({ containers: z.number(), unhealthy: z.number(), metrics: z.number(), breaching: z.number(), firing: z.number() }), sources: z.array(z.strictObject({ key: z.enum(['github', 'jenkins', 'docker', 'prometheus', 'grafana']), state: z.enum(['connected', 'stale', 'error', 'off']), detail: z.string() })),
  graph: z.array(z.strictObject({ id: z.string(), kind: z.enum(['container', 'pipeline']), name: z.string(), monitorId: id, status: z.enum(['healthy', 'degraded', 'down', 'unknown']), link: z.string() })),
});
export const copilotSource = z.strictObject({ id: z.string(), kind: z.string(), title: z.string(), excerpt: z.string(), at: nIso, link: nStr });
export const copilotTurn = z.strictObject({ question: z.string(), text: z.string(), engine: z.enum(['rules', 'ai']), note: nStr, sources: z.array(copilotSource), actions: z.array(z.strictObject({ label: z.string(), link: nStr, ask: nStr })), at: iso });
export const conversation = z.strictObject({ id, title: z.string(), turns: z.array(copilotTurn), updatedAt: iso });
export const link = z.strictObject({ kind: linkKind, key: z.string(), monitorId: nStr, repositoryId: nStr });
export { incident, sev };

export const body = {
  connectorCreate: z.strictObject({ kind: z.enum(['agent', 'grafana']), name: z.string().trim().min(1).max(60) }),
  link: z.strictObject({ kind: linkKind, key: z.string().min(1).max(200), monitorId: id.nullable(), repositoryId: id.nullable().default(null) }),
  version: z.strictObject({ version: z.number().int() }),
  approve: z.strictObject({ approvalToken: z.string().min(20).max(100), version: z.number().int() }),
  copilot: z.strictObject({ question: z.string().trim().min(1).max(500), conversationId: id.nullable().default(null), runId: id.nullable().default(null) }),
};
/* What a local connector may send. Everything is bounded here and redacted again on arrival. */
const at = z.number().int().min(0), s = (n: number) => z.string().max(n);
export const push = z.strictObject({
  batchId: z.string().regex(/^[\w-]{8,60}$/), sentAt: at, version: s(20),
  sources: z.array(z.strictObject({ kind: z.enum(['jenkins', 'docker', 'prometheus']), state: z.enum(['ok', 'error']), detail: s(200) })).max(3),
  builds: z.array(z.strictObject({ job: s(150).min(1), number: z.number().int().min(1), url: s(400).nullable(), result: z.enum(['SUCCESS', 'FAILURE', 'UNSTABLE', 'ABORTED', 'NOT_BUILT']).nullable(), startedAt: at, durationMs: at, branch: s(150).nullable(), sha: z.string().regex(/^[0-9a-f]{40}$/).nullable(), stages: z.array(z.strictObject({ name: s(100), status: s(30), durationMs: at })).max(40), log: z.strictObject({ text: s(60_000), partial: z.boolean() }).nullable() })).max(10),
  containers: z.array(z.strictObject({ name: s(120).min(1), image: s(200), state: s(20), health: s(20).nullable(), restarts: z.number().int().min(0), exitCode: z.number().int().nullable(), oomKilled: z.boolean(), memoryBytes: z.number().min(0).nullable(), memoryLimit: z.number().min(0).nullable(), startedAt: at.nullable(), log: s(8000).nullable() })).max(40).nullable(),
  metrics: z.array(z.strictObject({ key: z.string().regex(/^[\w.-]{1,60}$/), label: s(80).min(1), query: s(500), unit: s(12), warnAbove: z.number().nullable(), value: z.number().nullable(), at })).max(6),
  results: z.array(z.strictObject({ commandId: id, ok: z.boolean(), detail: s(200) })).max(10),
});
export const pushReply = z.strictObject({ commands: z.array(z.strictObject({ id, kind: z.literal('jenkins.rebuild'), job: z.string(), number: z.number() })), nextInSeconds: z.number() });
export const grafana = z.object({ alerts: z.array(z.object({ status: z.enum(['firing', 'resolved']), labels: z.record(z.string(), z.string()).default({}), annotations: z.record(z.string(), z.string()).default({}), startsAt: z.string(), endsAt: z.string().optional(), fingerprint: s(100).min(1), generatorURL: z.string().optional() })).max(50) });
