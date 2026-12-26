/** Statistics used by detection and charts. */
export const HISTOGRAM_BOUNDS = [50, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 8000] as const;
export const DETECTION = { window: 60, minimum: 30, warmupMs: 2000, alpha: 0.2, consecutive: 3 } as const;
export const COMPUTATION_VERSION = '2026-12-1';

export function median(xs: readonly number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b), h = s.length >> 1;
  return s.length % 2 ? s[h]! : (s[h - 1]! + s[h]!) / 2;
}
export function mad(xs: readonly number[]): number { const m = median(xs); return median(xs.map((x) => Math.abs(x - m))); }
/** Nearest-rank percentile. Returns null for an empty sample. */
export function percentile(xs: readonly number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil((p / 100) * s.length) - 1)]!;
}
export function ewma(xs: readonly number[], alpha: number = DETECTION.alpha): number[] {
  const out: number[] = [];
  for (const x of xs) out.push(out.length ? alpha * x + (1 - alpha) * out[out.length - 1]! : x);
  return out;
}
export interface Baseline { samples: number; median: number | null; mad: number | null; threshold: number; warmup: boolean }
/** `history` holds the preceding successful scheduled latencies within 24h. */
export function baseline(history: readonly number[], warmupMs: number = DETECTION.warmupMs): Baseline {
  const xs = history.slice(-DETECTION.window);
  if (xs.length < DETECTION.minimum) return { samples: xs.length, median: null, mad: null, threshold: warmupMs, warmup: true };
  const m = median(xs), d = mad(xs);
  return { samples: xs.length, median: m, mad: d, threshold: Math.max(1.8 * m, m + 3.5 * 1.4826 * d, m + 250), warmup: false };
}
export const isAnomalous = (latency: number, b: Baseline) => latency > b.threshold;

export function histogram(xs: readonly number[]): number[] {
  const h = new Array<number>(HISTOGRAM_BOUNDS.length + 1).fill(0);
  for (const x of xs) { const i = HISTOGRAM_BOUNDS.findIndex((b) => x <= b); h[i < 0 ? h.length - 1 : i]!++; }
  return h;
}
export const mergeHistograms = (hs: readonly number[][]) => hs.reduce((a, h) => a.map((v, i) => v + (h[i] ?? 0)), new Array<number>(HISTOGRAM_BOUNDS.length + 1).fill(0));
/** Upper bound of the bucket holding the nearest-rank percentile: an estimate, always labelled as one. */
export function histogramPercentile(h: readonly number[], p: number): number | null {
  const n = h.reduce((a, b) => a + b, 0);
  if (!n) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * n));
  let seen = 0;
  for (let i = 0; i < h.length; i++) { seen += h[i]!; if (seen >= rank) return HISTOGRAM_BOUNDS[Math.min(i, HISTOGRAM_BOUNDS.length - 1)]!; }
  return null;
}
export interface Availability { ok: number; known: number; expected: number; availability: number | null; coverage: number | null }
export function availability(ok: number, known: number, expected: number): Availability {
  return { ok, known, expected, availability: known > 0 ? ok / known : null, coverage: expected > 0 ? Math.min(1, known / expected) : null };
}
