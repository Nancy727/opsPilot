import { allows, cadenceAt, DAY, guardLevel, LIMITS, MINUTE, type Cadence, type GuardLevel } from '@opspilot/domain';
import type { Ctx } from './env';
import { all, HttpError, one } from './util';
/** Conservative row estimates. The integration suite measures real D1 metadata and fails if these are too low. */
export const COST = { checkWrites: 9, checkReads: 260, tickWrites: 6, tickReads: 120, mutationWrites: 40, readRequestRows: 500 } as const;
export const cadence = (c: Ctx): Promise<Cadence[]> => all<Cadence>(c.db, 'SELECT from_at AS "from", minutes FROM cadence ORDER BY from_at');

export async function consume(c: Ctx, scope: string, key: string, windowMs: number, limit: number, message: string) {
  const w = Math.floor(c.now / windowMs) * windowMs;
  const r = await c.db.prepare('INSERT INTO quotas (scope,key,window,used,expires_at) VALUES (?,?,?,1,?) ON CONFLICT (scope,key,window) DO UPDATE SET used = used + 1 WHERE used < ? RETURNING used').bind(scope, key, w, w + 2 * windowMs, limit).first<{ used: number }>();
  if (!r) throw new HttpError(429, 'quota_exceeded', message, { retryAfterSeconds: Math.max(1, Math.ceil((w + windowMs - c.now) / 1000)) });
}
export const used = async (c: Ctx, scope: string, key: string, windowMs: number) => (await one<{ used: number }>(c.db, 'SELECT used FROM quotas WHERE scope=? AND key=? AND window=?', scope, key, Math.floor(c.now / windowMs) * windowMs))?.used ?? 0;
export const bump = (c: Ctx, key: string, n: number) => { const w = Math.floor(c.now / DAY) * DAY; return c.db.prepare('INSERT INTO quotas (scope,key,window,used,expires_at) VALUES (\'usage\',?,?,?,?) ON CONFLICT (scope,key,window) DO UPDATE SET used = used + excluded.used').bind(key, w, Math.round(n), w + 2 * DAY); };

export async function usageRatio(c: Ctx): Promise<number> {
  const rows = await all<{ key: string; used: number }>(c.db, "SELECT key, used FROM quotas WHERE scope='usage' AND window=? AND key IN ('writes','reads','requests')", Math.floor(c.now / DAY) * DAY);
  const u = Object.fromEntries(rows.map((r) => [r.key, r.used]));
  return Math.max((u.writes ?? 0) / LIMITS.d1RowsWrittenPerDay, (u.reads ?? 0) / LIMITS.d1RowsReadPerDay, (u.requests ?? 0) / LIMITS.workerRequestsPerDay);
}
export const level = async (c: Ctx): Promise<GuardLevel> => guardLevel(await usageRatio(c));
export async function requireAllowed(c: Ctx, what: 'admissions' | 'manualProbe') {
  if (!allows(await level(c))[what]) throw new HttpError(429, 'quota_exceeded', 'The shared free allowance is nearly used today, so this is paused to protect scheduled checks. It resets at 00:00 UTC.', { retryAfterSeconds: Math.ceil((Math.floor(c.now / DAY) * DAY + DAY - c.now) / 1000) });
}
/** Changes apply from the next 10-minute boundary, so past expected slots never change. */
export async function adjustCadence(c: Ctx, l: GuardLevel) {
  const now = cadenceAt(c.now + 10 * MINUTE, await cadence(c)), want = allows(l).reducedCadence ? 10 : l === 'normal' ? 5 : now;
  if (now !== want) await c.db.prepare('INSERT OR REPLACE INTO cadence (from_at, minutes) VALUES (?,?)').bind((Math.floor(c.now / (10 * MINUTE)) + 1) * 10 * MINUTE, want).run();
}
/** Best-effort per-isolate limiter for reads and anonymous traffic. It avoids one D1 write per request, and IPs are never stored. */
const mem = new Map<string, { w: number; n: number }>(); let reads = 0;
export function memoryLimit(key: string, now: number, limit: number) {
  const w = Math.floor(now / MINUTE), e = mem.get(key);
  if (mem.size > 5000) mem.clear();
  if (!e || e.w !== w) { mem.set(key, { w, n: 1 }); return; }
  if (++e.n > limit) throw new HttpError(429, 'quota_exceeded', 'Too many requests. Wait a minute and try again.', { retryAfterSeconds: 60 });
}
export const resetMemoryLimits = () => { mem.clear(); reads = 0; };
export function countRead(c: Ctx): D1PreparedStatement[] {
  if (++reads < 50) return [];
  const n = reads; reads = 0; return [bump(c, 'reads', n * COST.readRequestRows), bump(c, 'requests', n)];
}
