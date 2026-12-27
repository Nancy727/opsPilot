export const APPROVAL_TTL = 5 * 60_000, FRESH_LOGIN = 10 * 60_000;
export interface RetryAllow { repo: string; workflowPath: string; sha: string }
export interface RunFacts { repoFullName: string; repoPrivate: boolean; repoFork: boolean; defaultBranch: string; defaultBranchProtected: boolean; headBranch: string; headSha: string; headRepoFullName: string | null; event: string; workflowPath: string; status: string; conclusion: string | null; currentDefaultSha: string; selfHosted: boolean }
export function retryEligibility(r: RunFacts, allow: readonly RetryAllow[]): string[] {
  const no: string[] = [];
  const path = r.workflowPath.split('@')[0]!;
  const a = allow.find((x) => x.repo.toLowerCase() === r.repoFullName.toLowerCase() && x.workflowPath === path);
  if (!a) no.push('The operator has not allowlisted this repository and workflow.');
  else if (a.sha !== r.headSha) no.push('The run does not use the reviewed commit.');
  if (r.currentDefaultSha !== r.headSha) no.push('The default branch has moved since this run.');
  if (r.repoPrivate) no.push('Private repositories can use billable runner minutes.');
  if (r.repoFork || r.headRepoFullName?.toLowerCase() !== r.repoFullName.toLowerCase()) no.push('Runs from forks are not eligible.');
  if (r.event.startsWith('pull_request')) no.push('Pull request runs are not eligible.');
  if (r.headBranch !== r.defaultBranch) no.push('The run is not on the default branch.');
  if (!r.defaultBranchProtected) no.push('The default branch is not protected.');
  if (r.status !== 'completed' || r.conclusion !== 'failure') no.push('The run is not in a failed state.');
  if (r.selfHosted) no.push('Only standard GitHub-hosted runners are eligible.');
  return no;
}
export type ActionState = 'proposed' | 'approved' | 'executing' | 'accepted' | 'succeeded' | 'failed' | 'unknown' | 'declined' | 'expired' | 'cancelled';

export type GuardLevel = 'normal' | 'conserve' | 'freeze' | 'reserve' | 'exhausted';
/** Usage ratio to behaviour. See section 13 of the contract. */
export function guardLevel(ratio: number): GuardLevel { return ratio >= 1 ? 'exhausted' : ratio >= 0.9 ? 'reserve' : ratio >= 0.8 ? 'freeze' : ratio >= 0.7 ? 'conserve' : 'normal'; }
export const allows = (l: GuardLevel) => ({
  ai: l === 'normal', admissions: l === 'normal' || l === 'conserve', manualProbe: l === 'normal' || l === 'conserve', housekeeping: l === 'normal', probes: l !== 'exhausted', reducedCadence: l === 'reserve' || l === 'exhausted',
});
export const LIMITS = {
  monitorsPerOwner: 3, verifyPerHour: 5, readsPerMinute: 180, mutationsPerMinute: 10, aiPerDay: 40, aiGlobalPerDay: 150, aiMaxTokens: 450, aiInputChars: 6000,
  d1RowsWrittenPerDay: 100_000, d1RowsReadPerDay: 5_000_000, workerRequestsPerDay: 100_000, neuronsPerDay: 10_000,
} as const;
export const RETRY_DELAYS = [60_000, 300_000, 900_000] as const;
/** Null means the delivery is terminal. `attempt` counts sends already made. */
export const nextRetry = (attempt: number, now: number, retryAfterMs = 0): number | null => attempt > RETRY_DELAYS.length ? null : now + Math.max(RETRY_DELAYS[attempt - 1]!, Math.min(retryAfterMs, 3_600_000));

export interface ScoreInput { observed: number; coverage: number | null; availability: number | null; withinBudget: number | null; incidentFree: number | null; deploySuccess: number | null; quickRecovery: number | null }
export interface ScorePart { key: string; label: string; weight: number; fraction: number | null; points: number | null }
export function healthScore(i: ScoreInput): { score: number | null; reason: string | null; parts: ScorePart[] } {
  const parts = ([['availability', 'Availability', 40, i.availability], ['latency', 'Checks within latency budget', 25, i.withinBudget], ['stability', 'Slots free of incident streaks', 20, i.incidentFree], ['deployments', 'Successful deployments', 10, i.deploySuccess], ['recovery', 'Incidents confirmed resolved in 30 minutes', 5, i.quickRecovery]] as const)
    .map(([key, label, weight, fraction]): ScorePart => ({ key, label, weight, fraction, points: null }));
  if (i.observed < 30) return { score: null, reason: `Needs 30 observations. ${i.observed} so far.`, parts };
  if ((i.coverage ?? 0) < 0.8) return { score: null, reason: 'Needs at least 80% coverage over seven days.', parts };
  const total = parts.reduce((a, p) => a + (p.fraction === null ? 0 : p.weight), 0);
  if (!total) return { score: null, reason: 'No data', parts };
  for (const p of parts) if (p.fraction !== null) p.points = Math.round(((p.weight * p.fraction * 100) / total) * 10) / 10;
  return { score: Math.round(parts.reduce((a, p) => a + (p.fraction === null ? 0 : (p.weight * p.fraction * 100) / total), 0)), reason: null, parts };
}
