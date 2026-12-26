/** Slot arithmetic. A slot is the UTC minute (epoch ms) at which a monitor's bucket is due. */
export const MINUTE = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
export const BUCKETS = 5;
export interface Interval { start: number; end: number | null }
export interface Cadence { from: number; minutes: number }
export const DEFAULT_CADENCE: readonly Cadence[] = [{ from: 0, minutes: 5 }];

export const floorMinute = (t: number) => Math.floor(t / MINUTE) * MINUTE;
export const floorDay = (t: number) => Math.floor(t / DAY) * DAY;
export function cadenceAt(t: number, periods: readonly Cadence[] = DEFAULT_CADENCE): number {
  let m = 5;
  for (const p of periods) if (p.from <= t) m = p.minutes;
  return m;
}
export const isDue = (slot: number, bucket: number, periods: readonly Cadence[] = DEFAULT_CADENCE) => (slot / MINUTE) % cadenceAt(slot, periods) === bucket;
export const within = (t: number, xs: readonly Interval[]) => xs.some((i) => t >= i.start && (i.end === null || t < i.end));

/** Slots expected in [from, to), after exclusions such as pauses and maintenance. */
export function expectedSlots(from: number, to: number, bucket: number, exclusions: readonly Interval[] = [], periods: readonly Cadence[] = DEFAULT_CADENCE): number[] {
  const out: number[] = [];
  let t = Math.ceil(from / MINUTE) * MINUTE;
  while (t < to && !isDue(t, bucket, periods)) t += MINUTE;
  while (t < to) {
    if (!within(t, exclusions)) out.push(t);
    t += MINUTE;
    while (t < to && !isDue(t, bucket, periods)) t += MINUTE;
  }
  return out;
}
/** True when at least one due slot was skipped between two observed slots. */
export function hasGap(last: number | null, slot: number, periods: readonly Cadence[] = DEFAULT_CADENCE): boolean {
  return last !== null && slot - last > Math.max(cadenceAt(last, periods), cadenceAt(slot, periods)) * MINUTE;
}
export const staleAfter = (now: number, periods: readonly Cadence[] = DEFAULT_CADENCE) => (cadenceAt(now, periods) + 2) * MINUTE;
