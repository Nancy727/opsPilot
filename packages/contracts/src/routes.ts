import { z } from 'zod';
import * as s from './schemas';
export type Auth = 'owner' | 'public' | 'webhook' | 'redirect';
export interface RouteDef { auth: Auth; summary: string; status: number; body?: z.ZodType; query?: z.ZodType; response: z.ZodType | null; idempotent?: boolean; fresh?: boolean }
const list = <T extends z.ZodType>(t: T) => z.array(t);
const q = <T extends z.ZodRawShape>(shape: T) => z.strictObject(shape);
const own = <const T extends Omit<RouteDef, 'auth'>>(r: T) => ({ auth: 'owner' as const, ...r });
const del = (summary: string) => own({ summary, status: 204, response: null });

/** Single source for server validation, the typed client and OpenAPI. */
export const routes = {
  'GET /health': { auth: 'public', summary: 'API status only', status: 200, response: z.strictObject({ status: z.literal('ok') }) },
  'GET /auth/github/start': { auth: 'redirect', summary: 'Begin GitHub sign-in', status: 302, query: q({ challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/), returnTo: z.string().max(200).optional() }), response: null },
  'GET /auth/github/callback': { auth: 'redirect', summary: 'GitHub sign-in callback', status: 302, response: null },
  'POST /auth/exchange': { auth: 'public', summary: 'Redeem the one-time handoff', status: 200, body: s.body.exchange, response: z.strictObject({ token: z.string(), expiresAt: s.iso }) },
  'GET /me': own({ summary: 'Current identity', status: 200, response: s.me }),
  'PATCH /me': own({ summary: 'Update preferences', status: 200, body: s.body.mePatch, response: s.me }),
  'DELETE /me': own({ summary: 'Delete account (recent sign-in required)', status: 204, response: null, fresh: true }),
  'POST /logout': own({ summary: 'End this session', status: 204, response: null }),
  'POST /me/revoke-sessions': own({ summary: 'End every session', status: 204, response: null }),
  'GET /me/export': own({ summary: 'Private data export without credentials', status: 200, response: z.record(z.string(), z.unknown()) }),
  'GET /overview': own({ summary: 'Owner overview', status: 200, response: s.overview }),
  'GET /usage': own({ summary: 'Quota and guard level', status: 200, response: s.usage }),
  'GET /monitors': own({ summary: 'List monitors', status: 200, query: q({ ...s.page, search: z.string().max(80).optional() }), response: list(s.monitor) }),
  'POST /monitors': own({ summary: 'Create an unverified monitor', status: 201, body: s.body.monitorCreate, response: s.monitorCreated, idempotent: true }),
  'GET /monitors/:id': own({ summary: 'Read a monitor', status: 200, response: s.monitor }),
  'PATCH /monitors/:id': own({ summary: 'Edit a monitor', status: 200, body: s.body.monitorPatch, response: s.monitor }),
  'DELETE /monitors/:id': del('Delete a monitor and its records'),
  'POST /monitors/:id/challenge': own({ summary: 'Issue a new ownership challenge', status: 201, body: s.body.empty, response: s.challenge, idempotent: true }),
  'POST /monitors/:id/verify': own({ summary: 'Check the proof file and activate', status: 200, body: s.body.empty, response: s.monitor }),
  'POST /monitors/:id/recheck': own({ summary: 'Run one manual probe', status: 202, body: s.body.empty, response: s.check, idempotent: true }),
  'POST /monitors/:id/pause': own({ summary: 'Pause monitoring', status: 200, body: s.body.empty, response: s.monitor }),
  'POST /monitors/:id/resume': own({ summary: 'Resume monitoring', status: 200, body: s.body.empty, response: s.monitor }),
  'PUT /monitors/:id/dependencies': own({ summary: 'Replace owner-defined dependencies', status: 200, body: s.body.dependencies, response: s.monitor }),
  'GET /monitors/:id/checks': own({ summary: 'Check history with gaps', status: 200, query: q({ ...s.page, range: s.range.default('24h') }), response: list(s.check) }),
  'GET /monitors/:id/series': own({ summary: 'Chart series', status: 200, query: q({ range: s.range.default('24h') }), response: s.series }),
  'GET /incidents': own({ summary: 'List incidents', status: 200, query: q({ ...s.page, monitorId: s.id.optional(), severity: s.severity.optional(), lifecycle: z.enum(['active', 'open', 'acknowledged', 'recovering', 'resolved']).optional(), from: s.iso.optional(), to: s.iso.optional() }), response: list(s.incident) }),
  'GET /incidents/:id': own({ summary: 'Incident with evidence', status: 200, response: s.incidentDetail }),
  'GET /incidents/:id/report': own({ summary: 'Structured postmortem', status: 200, response: s.report }),
  'POST /incidents/:id/acknowledge': own({ summary: 'Take ownership', status: 200, body: s.body.ack, response: s.incident }),
  'POST /incidents/:id/notes': own({ summary: 'Add a note, redacted excerpt, cause, prevention task or retry review', status: 201, body: s.body.note, response: s.incidentEvent, idempotent: true }),
  'POST /incidents/:id/diagnose': own({ summary: 'Produce a diagnosis', status: 201, body: s.body.empty, response: s.diagnosis, idempotent: true }),
  'POST /incidents/:id/ask': own({ summary: 'Ask about this incident', status: 200, body: s.body.ask, response: s.answer }),
  'POST /incidents/:id/proposals': own({ summary: 'Propose a failed-job retry (recent sign-in required)', status: 201, body: s.body.propose, response: s.proposal, idempotent: true, fresh: true }),
  'POST /incidents/:id/save-fix': own({ summary: 'Save a verified fix', status: 201, body: s.body.saveFix, response: s.document, idempotent: true }),
  'GET /actions/:id': own({ summary: 'Action state', status: 200, response: s.action }),
  'POST /actions/:id/approve': own({ summary: 'Approve once (recent sign-in required)', status: 202, body: s.body.approve, response: s.action, idempotent: true, fresh: true }),
  'POST /actions/:id/decline': own({ summary: 'Decline', status: 200, body: s.body.decline, response: s.action }),
  'GET /deployments': own({ summary: 'Confirmed deployment records', status: 200, query: q({ ...s.page, monitorId: s.id.optional(), repo: z.string().max(140).optional() }), response: list(s.deployment) }),
  'GET /runs': own({ summary: 'Workflow runs', status: 200, query: q({ ...s.page, monitorId: s.id.optional(), repo: z.string().max(140).optional() }), response: list(s.workflowRun) }),
  'GET /documents': own({ summary: 'List or search knowledge', status: 200, query: q({ ...s.page, query: z.string().max(200).optional(), archived: z.enum(['true', 'false']).optional() }), response: list(s.document) }),
  'POST /documents': own({ summary: 'Add a runbook', status: 201, body: s.body.documentCreate, response: s.document, idempotent: true }),
  'GET /documents/:id': own({ summary: 'Read a document', status: 200, response: s.document }),
  'PATCH /documents/:id': own({ summary: 'Edit or archive a document', status: 200, body: s.body.documentPatch, response: s.document }),
  'DELETE /documents/:id': del('Delete a document'),
  'GET /boards': own({ summary: 'List boards', status: 200, response: list(s.board) }),
  'POST /boards': own({ summary: 'Create a board', status: 201, body: s.body.boardCreate, response: s.board, idempotent: true }),
  'PATCH /boards/:id': own({ summary: 'Rename a board', status: 200, body: s.body.boardPatch, response: s.board }),
  'DELETE /boards/:id': del('Delete a board; source records remain'),
  'PUT /boards/:id/pins': own({ summary: 'Replace ordered pins', status: 200, body: s.body.pins, response: s.board }),
  'GET /integrations': own({ summary: 'List integrations', status: 200, response: list(s.integration) }),
  'POST /integrations/github/start': own({ summary: 'Begin GitHub App installation', status: 201, body: s.body.githubStart, response: z.strictObject({ url: z.string() }), idempotent: true }),
  'GET /integrations/github/callback': { auth: 'redirect', summary: 'GitHub App installation callback', status: 302, response: null },
  'PUT /integrations/:id/repositories': own({ summary: 'Select repositories', status: 200, body: s.body.repositories, response: s.integration }),
  'DELETE /integrations/:id': del('Revoke an integration'),
  'POST /hooks/github': { auth: 'webhook', summary: 'GitHub App webhook', status: 202, response: null },
  'POST /hooks/telegram': { auth: 'webhook', summary: 'Telegram webhook', status: 202, response: null },
  'GET /channels': own({ summary: 'List alert channels', status: 200, response: list(s.channel) }),
  'POST /channels': own({ summary: 'Pair Telegram or register Discord', status: 201, body: s.body.channelCreate, response: s.channelCreated, idempotent: true }),
  'POST /channels/:id/test': own({ summary: 'Queue a test alert', status: 202, body: s.body.empty, response: s.delivery, idempotent: true }),
  'PATCH /channels/:id': own({ summary: 'Enable or disable', status: 200, body: s.body.channelPatch, response: s.channel }),
  'DELETE /channels/:id': del('Revoke a channel'),
  'GET /channels/:id/deliveries': own({ summary: 'Delivery history', status: 200, query: q(s.page), response: list(s.delivery) }),
  'GET /status-page': own({ summary: 'Status page settings', status: 200, response: s.statusPage }),
  'PUT /status-page': own({ summary: 'Replace status page settings', status: 200, body: s.body.statusPage, response: s.statusPage }),
  'POST /status-page/publish': own({ summary: 'Publish', status: 200, body: s.body.empty, response: s.statusPage, idempotent: true }),
  'POST /status-page/unpublish': own({ summary: 'Unpublish immediately', status: 200, body: s.body.empty, response: s.statusPage }),
  'POST /status-page/updates': own({ summary: 'Add a public update', status: 201, body: s.body.publicUpdate, response: s.publicUpdate, idempotent: true }),
  'DELETE /status-page/updates/:id': del('Remove a public update'),
  'GET /maintenance': own({ summary: 'List maintenance windows', status: 200, query: q(s.page), response: list(s.maintenance) }),
  'POST /maintenance': own({ summary: 'Schedule maintenance', status: 201, body: s.body.maintenance, response: s.maintenance, idempotent: true }),
  'DELETE /maintenance/:id': del('Cancel maintenance'),
  'GET /public/status/:slug': { auth: 'public', summary: 'Published status projection', status: 200, response: s.publicStatus },
} as const satisfies Record<string, RouteDef>;

export type RouteKey = keyof typeof routes;
type R<K extends RouteKey> = (typeof routes)[K];
export type BodyIn<K extends RouteKey> = R<K> extends { body: infer B extends z.ZodType } ? z.input<B> : undefined;
export type BodyOut<K extends RouteKey> = R<K> extends { body: infer B extends z.ZodType } ? z.output<B> : undefined;
export type QueryIn<K extends RouteKey> = R<K> extends { query: infer Q extends z.ZodType } ? z.input<Q> : undefined;
export type QueryOut<K extends RouteKey> = R<K> extends { query: infer Q extends z.ZodType } ? z.output<Q> : undefined;
export type Res<K extends RouteKey> = R<K> extends { response: infer S extends z.ZodType } ? z.output<S> : null;
type Params<P extends string> = P extends `${string}:${infer N}/${infer T}` ? { [k in N | keyof Params<T>]: string } : P extends `${string}:${infer N}` ? { [k in N]: string } : object;
export type PathParams<K extends RouteKey> = Params<K>;
