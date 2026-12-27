import model from './slowdown.model.json';
import { median } from './stats';
/** A trained model that recognises a slowdown from the last 60 successful checks. Trained by ml/latency.py, which also records its scores. */
type Node = number | [feature: number, threshold: number, left: number, right: number];
const TREES = model.trees as unknown as Node[][];
export const SLOWDOWN = { version: model.version, level: model.level, minimum: 60, floorMs: 80, usual: 1.35 } as const;
export function slowdownProbability(history: readonly number[], latency: number): number {
  const h = history.slice(-60).map((x) => Math.log(Math.max(x, 1))), n = h.length, v = Math.log(Math.max(latency, 1)), med = median(h), mad = median(h.map((x) => Math.abs(x - med))), sorted = [...h].sort((a, b) => a - b), recent = h.slice(-6);
  const f = [v - med, (v - med) / (1.4826 * mad + 0.05), v - sorted[n >> 2]!, h[n - 1]! - med, h[n - 2]! - med, recent.reduce((a, b) => a + b, 0) / recent.length - med, mad, h.filter((x) => x > v).length / n, v].map(Math.fround);
  let z = model.init; for (const t of TREES) { let i = 0, x = t[0]!; while (typeof x !== 'number') { i = f[x[0]]! <= x[1] ? x[2] : x[3]; x = t[i]!; } z += x; } return 1 / (1 + Math.exp(-z));
}
/** Null when there is too little history, or when the rise is too small to matter. */
export function slowdown(history: readonly number[], latency: number): { probability: number; median: number } | null {
  if (history.length < SLOWDOWN.minimum) return null; const xs = history.slice(-60), m = median(xs); if (latency < m + SLOWDOWN.floorMs) return null; const probability = slowdownProbability(xs, latency); return probability >= SLOWDOWN.level ? { probability, median: m } : null;
}
/** A daily pattern is not a slowdown: `yesterday` holds the checks within 15 minutes of the same time a day earlier. */
export const usualForThisTime = (latency: number, yesterday: readonly number[]) => yesterday.length >= 5 && latency <= SLOWDOWN.usual * median(yesterday);
