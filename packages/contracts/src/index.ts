import type { z } from 'zod';
import type * as v from './devops';
import type * as s from './schemas';
/** Version of the AI disclosure. Raise it whenever more kinds of data can be sent, and everyone is asked again. */
export const AI_CONSENT = '2026-12-meaning';
export * as devops from './devops';
export * as schemas from './schemas';
export * from './routes';
export * from './client';
export type Monitor = z.output<typeof s.monitor>; export type Check = z.output<typeof s.check>; export type Series = z.output<typeof s.series>;
export type Incident = z.output<typeof s.incident>; export type IncidentDetail = z.output<typeof s.incidentDetail>; export type Evidence = z.output<typeof s.evidence>;
export type Action = z.output<typeof s.action>; export type Deployment = z.output<typeof s.deployment>; export type WorkflowRun = z.output<typeof s.workflowRun>;
export type KnowledgeDocument = z.output<typeof s.document>; export type Board = z.output<typeof s.board>; export type Pin = z.output<typeof s.pin>;
export type Channel = z.output<typeof s.channel>; export type Integration = z.output<typeof s.integration>; export type StatusPage = z.output<typeof s.statusPage>;
export type PublicStatus = z.output<typeof s.publicStatus>; export type Overview = z.output<typeof s.overview>; export type Usage = z.output<typeof s.usage>; export type Me = z.output<typeof s.me>;
export type ErrorCode = z.output<typeof s.errorCode>; export type DiagnosisRecord = z.output<typeof s.diagnosis>; export type AnswerRecord = z.output<typeof s.answer>; export type ReportRecord = z.output<typeof s.report>;
export type PipelineRun = z.output<typeof v.run>; export type RunDetail = z.output<typeof v.runDetail>; export type PipelineSummary = z.output<typeof v.pipelineSummary>; export type Fix = z.output<typeof v.fix>; export type Hunk = z.output<typeof v.hunk>; export type Command = z.output<typeof v.command>; export type Connector = z.output<typeof v.connector>;
export type Container = z.output<typeof v.container>; export type Metric = z.output<typeof v.metric>; export type Alert = z.output<typeof v.alert>; export type Explanation = z.output<typeof v.explanation>; export type RelatedEvent = z.output<typeof v.related>; export type Conversation = z.output<typeof v.conversation>; export type Push = z.output<typeof v.push>; export type PushReply = z.output<typeof v.pushReply>; export type PastFailure = z.output<typeof v.memory>; export type PipelineAction = z.output<typeof v.pipelineAction>; export type Comparison = z.output<typeof v.comparison>; export type Analysis = z.output<typeof v.analysis>;
