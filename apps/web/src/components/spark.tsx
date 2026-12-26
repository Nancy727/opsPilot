import type { Series } from '@opspilot/contracts';
import { ms } from '../lib/format';
export function Sparkline({ values, label }: { values: (number | null)[]; label: string }) {
  const ok = values.filter((v): v is number => v !== null); if (ok.length < 2) return <p className="text-sm text-ink-2">Not enough checks for a trend yet.</p>;
  const hi = Math.max(...ok), lo = Math.min(...ok), mid = (hi + lo) / 2, span = Math.max(hi - lo, hi * 0.25, 1), x = (i: number) => (i / (values.length - 1)) * 236 + 2, y = (v: number) => 24 - ((v - mid) / span) * 40; let d = '', pen = false;
  values.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; }); const li = values.length - 1, lv = values[li];
  return <svg role="img" aria-label={`${label}: ${ok.length} checks between ${ms(lo)} and ${ms(hi)}, latest ${ms(lv)}`} viewBox="0 0 244 48" className="h-12 w-full" preserveAspectRatio="none"><path d={d} fill="none" stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" />{lv != null && <path d={`M${x(li)} ${y(lv)}h0`} stroke="var(--accent)" strokeWidth="8" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}</svg>;
}
/** One bar per expected slot. Missing slots are short and hollow, so gaps never look healthy. */
export function SlotStrip({ s }: { s: Series }) {
  const xs = s.resolution === 'day' ? s.days.map((d) => (!d.known ? 'missing' : d.ok === d.known ? 'ok' : 'fail')) : s.points.map((p) => p.result), n = xs.length; if (!n) return null; const w = 1000 / n, c = (r: string) => xs.filter((x) => x === r).length;
  return <div><svg role="img" aria-label={`${c('ok')} healthy, ${c('fail')} with failures, ${n - c('ok') - c('fail')} unknown or missing`} viewBox="0 0 1000 32" preserveAspectRatio="none" className="h-8 w-full">{xs.map((r, i) => <rect key={i} x={i * w} width={Math.max(w - (n > 200 ? 0.6 : 2), 1)} y={r === 'ok' ? 6 : r === 'fail' ? 0 : 20} height={r === 'ok' ? 26 : r === 'fail' ? 32 : 12} fill={r === 'ok' ? 'var(--healthy)' : r === 'fail' ? 'var(--critical)' : 'var(--control)'} />)}</svg><p className="mt-1 text-xs text-ink-2">Tall bars failed, medium bars were healthy, short bars have no usable result.</p></div>;
}
export function DayHistory({ days }: { days: { day: string; availability: number | null; coverage: number | null }[] }) {
  const pad = [...Array(Math.max(0, 90 - days.length)).fill(null), ...days] as (typeof days[number] | null)[];
  return <svg role="img" aria-label={`Daily history for ${days.length} days`} viewBox="0 0 900 34" preserveAspectRatio="none" className="h-9 w-full">{pad.map((d, i) => { const a = d?.availability ?? null; return <rect key={i} x={i * 10} width="8" y={a === null ? 24 : a < 1 ? 0 : 4} height={a === null ? 10 : a < 1 ? 34 : 30} fill={a === null ? 'var(--control)' : a >= 1 ? 'var(--healthy)' : a >= 0.95 ? 'var(--warning)' : 'var(--critical)'} />; })}</svg>;
}
