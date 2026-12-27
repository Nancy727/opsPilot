import { z } from 'zod';
export const id = z.string().regex(/^[A-Za-z0-9_-]{8,40}$/);
export const iso = z.iso.datetime();
const nIso = iso.nullable(), nStr = z.string().nullable(), nNum = z.number().nullable();
const name = z.string().trim().min(1).max(80);
export const displayStatus = z.enum(['unknown', 'healthy', 'suspect', 'degraded', 'down', 'recovering', 'paused', 'maintenance']);
export const severity = z.enum(['critical', 'warning']);
export const lifecycle = z.enum(['open', 'acknowledged', 'recovering', 'resolved']);
export const environment = z.enum(['production', 'staging', 'development']);
export const expected = z.union([z.literal('2xx'), z.number().int().min(200).max(299)]);
export const range = z.enum(['1h', '24h', '7d', '30d', '90d']);
export const errorCode = z.enum(['bad_request', 'unauthorized', 'reauth_required', 'forbidden', 'not_found', 'conflict', 'idempotency_required', 'too_large', 'verification_failed', 'unsupported_target', 'quota_exceeded', 'capacity_full', 'dependency_unavailable', 'not_configured', 'internal']);
export const errorBody = z.strictObject({ error: z.strictObject({ code: errorCode, message: z.string(), fieldErrors: z.record(z.string(), z.string()).optional(), retryAfterSeconds: z.number().int().optional() }), requestId: z.string() });
export const meta = z.strictObject({ requestId: z.string(), nextCursor: nStr, serverTime: iso });

export const preferences = z.strictObject({ aiOptIn: z.boolean(), alertLabel: z.enum(['alias', 'service']) });
export const me = z.strictObject({ id, login: z.string(), preferences, authenticatedAt: iso, sessionExpiresAt: iso, capabilities: z.strictObject({ ai: z.boolean(), aiRunsOn: z.enum(['cloudflare', 'this_computer']).nullable(), meaningSearch: z.boolean(), github: z.boolean(), githubRetry: z.boolean(), githubFix: z.boolean(), telegram: z.boolean(), discord: z.boolean(), hostSuffixes: z.array(z.string()) }) });
export const monitor = z.strictObject({
  id, name: z.string(), environment, url: z.string(), host: z.string(), expected, marker: nStr, status: displayStatus, statusReason: z.string(), lastCheckAt: nIso, lastResult: z.enum(['ok', 'fail', 'unknown', 'throttled']).nullable(), lastCode: nNum, lastLatencyMs: nNum, lastReason: nStr,
  verification: z.enum(['pending', 'verified', 'expired']), verifiedUntil: nIso, paused: z.boolean(), latencyBudgetMs: z.number(), activeIncidentId: nStr, dependencies: z.array(id), version: z.number().int(), createdAt: iso,
});
export const challenge = z.strictObject({ token: z.string(), path: z.string(), url: z.string(), expiresAt: iso });
export const monitorCreated = z.strictObject({ monitor, challenge });
export const check = z.strictObject({ id: z.string(), at: iso, kind: z.enum(['scheduled', 'manual', 'initial', 'maintenance']), result: z.enum(['ok', 'fail', 'unknown', 'throttled', 'missing']), code: nNum, latencyMs: nNum, reason: z.string(), threshold: nNum, anomalous: z.boolean() });
export const seriesPoint = z.strictObject({ at: iso, result: z.enum(['ok', 'fail', 'unknown', 'throttled', 'missing']), latencyMs: nNum, ewmaMs: nNum, thresholdMs: nNum });
export const dayPoint = z.strictObject({ day: iso, expected: z.number(), known: z.number(), ok: z.number(), availability: nNum, coverage: nNum, p50Ms: nNum, p95Ms: nNum, incidentMinutes: z.number() });
export const availability = z.strictObject({ ok: z.number(), known: z.number(), expected: z.number(), availability: nNum, coverage: nNum });
export const deployment = z.strictObject({ id, monitorId: nStr, repo: z.string(), environment: z.string(), branch: nStr, sha: z.string(), state: z.string(), url: nStr, at: iso, before: z.array(check), after: z.array(check), evidence: z.enum(['sufficient', 'sparse', 'ambiguous', 'not_deployed']) });
export const workflowRun = z.strictObject({ id, monitorId: nStr, repo: z.string(), workflow: z.string(), branch: z.string(), sha: z.string(), runId: z.string(), attempt: z.number(), status: z.string(), conclusion: nStr, url: nStr, at: iso });
export const series = z.strictObject({
  range, from: iso, to: iso, resolution: z.enum(['check', 'day']), points: z.array(seriesPoint), days: z.array(dayPoint), availability, p50Ms: nNum, p95Ms: nNum, percentileMethod: z.enum(['nearest_rank', 'histogram_estimate']), samples: z.number(),
  threshold: z.strictObject({ ms: z.number(), samples: z.number(), medianMs: nNum, madMs: nNum, warmup: z.boolean() }), markers: z.array(z.strictObject({ at: iso, label: z.string() })), computationVersion: z.string(),
  score: z.strictObject({ score: nNum, reason: nStr, parts: z.array(z.strictObject({ key: z.string(), label: z.string(), weight: z.number(), fraction: nNum, points: nNum })) }),
});
export const incident = z.strictObject({ id, monitorId: id, service: z.string(), environment, lifecycle, severity, fingerprint: z.string(), summary: z.string(), firstBadAt: iso, detectedAt: iso, acknowledgedAt: nIso, recoveredAt: nIso, confirmedAt: nIso, durationMinutes: nNum, cause: nStr, version: z.number().int() });
export const incidentEvent = z.strictObject({ id, type: z.string(), at: iso, text: z.string(), actor: z.enum(['system', 'owner', 'github']) });
export const evidence = z.strictObject({ id: z.string(), kind: z.enum(['check', 'threshold', 'deployment', 'workflow', 'excerpt', 'knowledge']), text: z.string(), at: nIso, url: nStr, snapshotVersion: z.number().int() });
const claim = z.strictObject({ text: z.string(), evidenceIds: z.array(z.string()) });
export const diagnosis = z.strictObject({ id: nStr, engine: z.enum(['rules', 'ai']), fallbackReason: nStr, evidenceVersion: z.number().int(), createdAt: iso, result: z.strictObject({ summary: z.string(), facts: z.array(claim), hypotheses: z.array(z.strictObject({ text: z.string(), evidenceIds: z.array(z.string()), missing: z.string() })), nextChecks: z.array(z.string()), verification: z.array(z.string()), suggestedAction: nStr }) });
export const actionState = z.enum(['proposed', 'approved', 'executing', 'accepted', 'succeeded', 'failed', 'unknown', 'declined', 'expired', 'cancelled']);
export const action = z.strictObject({ id, incidentId: id, kind: z.literal('github.rerun_failed_jobs'), repo: z.string(), runId: z.string(), sha: z.string(), workflow: z.string(), state: actionState, snapshotVersion: z.number().int(), permissions: z.array(z.string()), impact: z.string(), undo: z.string(), expiresAt: iso, version: z.number().int(), providerResult: nStr, history: z.array(z.strictObject({ state: actionState, at: iso })), reviewUrl: z.string() });
export const proposal = z.strictObject({ action, approvalToken: z.string() });
export const incidentDetail = z.strictObject({ incident, events: z.array(incidentEvent), evidence: z.array(evidence), diagnosis: diagnosis.nullable(), actions: z.array(action), candidateRuns: z.array(workflowRun), reviewRequired: z.boolean() });
export const report = z.strictObject({
  title: z.string(), service: z.string(), environment: z.string(), severity: z.string(), lifecycle: z.string(), firstBadAt: z.string(), detectedAt: z.string(), acknowledgedAt: nStr, recoveredAt: nStr, confirmedAt: nStr, durationMinutes: nNum, coverage: z.strictObject({ expected: z.number(), known: z.number() }), cause: nStr,
  timeline: z.array(z.strictObject({ at: z.string(), type: z.string(), text: z.string() })), evidence: z.array(z.strictObject({ id: z.string(), text: z.string() })), actions: z.array(z.strictObject({ state: z.string(), text: z.string() })), diagnosis: diagnosis.shape.result.nullable(), prevention: z.array(z.string()), fictional: z.boolean().optional(),
});
export const source = z.strictObject({ id: z.string(), title: z.string(), excerpt: z.string(), updatedAt: nIso, score: nNum, components: z.strictObject({ fingerprint: z.number(), coverage: z.number(), service: z.number(), verified: z.number(), meaning: z.number() }).nullable() });
export const answer = z.strictObject({ text: z.string(), engine: z.enum(['rules', 'ai']), sources: z.array(source) });
export const document = z.strictObject({ id, title: z.string(), body: z.string(), origin: z.enum(['runbook', 'incident_fix', 'analysis']), incidentId: nStr, monitorId: nStr, verified: z.boolean(), archived: z.boolean(), version: z.number().int(), createdAt: iso, updatedAt: iso });
export const resourceType = z.enum(['monitor', 'incident', 'document', 'deployment']);
export const pin = z.strictObject({ resourceType, resourceId: id });
export const board = z.strictObject({ id, name: z.string(), pins: z.array(pin), version: z.number().int(), createdAt: iso });
export const repository = z.strictObject({ id, repoId: z.string(), fullName: z.string(), private: z.boolean(), monitorId: nStr, retryAllowed: z.boolean() });
export const integration = z.strictObject({ id, provider: z.enum(['github', 'github_retry', 'github_fix']), account: z.string(), permissions: z.array(z.string()), revoked: z.boolean(), createdAt: iso, repositories: z.array(repository) });
export const channel = z.strictObject({ id, provider: z.enum(['telegram', 'discord']), label: z.string(), state: z.enum(['pairing', 'awaiting_confirmation', 'active', 'disabled', 'revoked']), createdAt: iso, lastDelivery: z.strictObject({ state: z.string(), at: iso }).nullable() });
export const channelCreated = z.strictObject({ channel, pairing: z.strictObject({ code: z.string(), command: z.string(), expiresAt: iso }).nullable() });
export const delivery = z.strictObject({ id, event: z.string(), state: z.enum(['pending', 'sending', 'sent', 'failed', 'cancelled']), attempts: z.number(), lastError: nStr, nextAt: nIso, updatedAt: iso });
export const publicUpdate = z.strictObject({ id, text: z.string(), state: z.enum(['investigating', 'monitoring', 'resolved', 'notice']), at: iso });
export const statusPage = z.strictObject({ slug: nStr, title: z.string(), published: z.boolean(), services: z.array(z.strictObject({ monitorId: id, alias: z.string() })), updates: z.array(publicUpdate) });
export const maintenance = z.strictObject({ id, monitorId: id, service: z.string(), startsAt: iso, endsAt: iso, message: z.string() });
export const publicStatus = z.strictObject({
  title: z.string(), generatedAt: iso, services: z.array(z.strictObject({ name: z.string(), status: displayStatus, lastCheckAt: nIso, availability: nNum, coverage: nNum, history: z.array(z.strictObject({ day: iso, availability: nNum, coverage: nNum })) })),
  maintenance: z.array(z.strictObject({ service: z.string(), startsAt: iso, endsAt: iso, message: z.string() })), updates: z.array(z.strictObject({ text: z.string(), state: z.string(), at: iso })),
});
export const overview = z.strictObject({ counts: z.strictObject({ healthy: z.number(), degraded: z.number(), down: z.number(), unknown: z.number(), other: z.number() }), monitors: z.array(monitor), sparklines: z.record(z.string(), z.array(nNum)), incidents: z.array(incident), deployments: z.array(deployment), fixes: z.array(document), scheduler: z.strictObject({ lastCompletedAt: nIso, stale: z.boolean() }) });
export const usage = z.strictObject({ level: z.enum(['normal', 'conserve', 'freeze', 'reserve', 'exhausted']), ratio: z.number(), cadenceMinutes: z.number(), monitors: z.strictObject({ used: z.number(), limit: z.number(), betaUsed: z.number(), betaLimit: z.number() }), ai: z.strictObject({ enabled: z.boolean(), usedToday: z.number(), limit: z.number() }), verification: z.strictObject({ usedThisHour: z.number(), limit: z.number() }), documents: z.strictObject({ used: z.number(), limit: z.number() }), resetsAt: iso });

/* Request bodies: strict, so unknown fields are rejected. */
export const body = {
  exchange: z.strictObject({ handoff: z.string().min(20).max(200), verifier: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/) }),
  mePatch: z.strictObject({ aiOptIn: z.boolean().optional(), alertLabel: z.enum(['alias', 'service']).optional(), consentVersion: z.string().max(20).optional() }),
  monitorCreate: z.strictObject({ name, environment, url: z.string().min(1).max(512), expected: expected.default('2xx'), marker: z.string().min(1).max(80).nullable().default(null) }),
  monitorPatch: z.strictObject({ version: z.number().int(), name: name.optional(), environment: environment.optional(), url: z.string().max(512).optional(), expected: expected.optional(), marker: z.string().min(1).max(80).nullable().optional(), latencyBudgetMs: z.number().int().min(100).max(8000).optional() }),
  dependencies: z.strictObject({ targetIds: z.array(id).max(10) }),
  empty: z.strictObject({}),
  note: z.strictObject({ version: z.number().int(), kind: z.enum(['note', 'excerpt', 'cause', 'prevention', 'review']), text: z.string().trim().min(1).max(8192) }),
  ask: z.strictObject({ question: z.string().trim().min(1).max(1000), history: z.array(z.strictObject({ question: z.string().max(1000), answer: z.string().max(2000) })).max(4).default([]) }),
  ack: z.strictObject({ version: z.number().int() }),
  propose: z.strictObject({ runId: z.string().regex(/^\d{1,20}$/) }),
  saveFix: z.strictObject({ title: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(20_000) }),
  approve: z.strictObject({ approvalToken: z.string().min(20).max(100), version: z.number().int() }),
  decline: z.strictObject({ version: z.number().int() }),
  documentCreate: z.strictObject({ title: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(40_000), monitorId: id.nullable().default(null), origin: z.enum(['runbook', 'analysis']).default('runbook') }),
  documentPatch: z.strictObject({ version: z.number().int(), title: z.string().trim().min(1).max(120).optional(), body: z.string().trim().min(1).max(40_000).optional(), monitorId: id.nullable().optional(), archived: z.boolean().optional() }),
  boardCreate: z.strictObject({ name }), boardPatch: z.strictObject({ name, version: z.number().int() }),
  pins: z.strictObject({ version: z.number().int(), pins: z.array(pin).max(100) }),
  githubStart: z.strictObject({ access: z.enum(['read', 'retry', 'fix']).default('read') }),
  repositories: z.strictObject({ repositories: z.array(z.strictObject({ repoId: z.string().regex(/^\d{1,20}$/), monitorId: id.nullable() })).max(20) }),
  channelCreate: z.discriminatedUnion('provider', [z.strictObject({ provider: z.literal('telegram') }), z.strictObject({ provider: z.literal('discord'), webhookUrl: z.string().max(300) })]),
  channelPatch: z.strictObject({ enabled: z.boolean() }),
  statusPage: z.strictObject({ slug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/), title: name, services: z.array(z.strictObject({ monitorId: id, alias: name })).max(10) }),
  publicUpdate: z.strictObject({ text: z.string().trim().min(1).max(500), state: z.enum(['investigating', 'monitoring', 'resolved', 'notice']), confirmPublic: z.literal(true) }),
  maintenance: z.strictObject({ monitorId: id, startsAt: iso, endsAt: iso, message: z.string().trim().min(1).max(280) }),
};
export const page = { cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(50).default(20) };
export type Schema = z.ZodType;
