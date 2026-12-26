/** Projection shared by the WebGL scene, the SVG fallback and the HTML labels: orthographic camera at [4,3,6] looking at the origin. */
const L = Math.hypot(4, 3, 6), d = [4 / L, 3 / L, 6 / L] as const, rl = Math.hypot(d[2], d[0]);
const right = [d[2] / rl, 0, -d[0] / rl] as const, up = [d[1] * right[2], d[2] * right[0] - d[0] * right[2], -d[1] * right[0]] as const;
export type V3 = readonly [number, number, number];
export const project = (p: V3, s: number) => ({ x: (p[0] * right[0] + p[2] * right[2]) * s, y: -(p[0] * up[0] + p[1] * up[1] + p[2] * up[2]) * s });
export const RADIUS = 2.4;
export const nodeAt = (i: number, n: number, turn = 0): V3 => { const a = (i / Math.max(n, 1)) * Math.PI * 2 + turn; return [RADIUS * Math.cos(a), 0, RADIUS * Math.sin(a)]; };
export interface MapPlace { id: string; parent?: string | undefined }
/** Services sit on the ring. Containers and pipelines sit outside it, next to the service they belong to. */
export function positions(nodes: readonly MapPlace[], turn = 0): V3[] {
  const main = nodes.filter((n) => !n.parent); return nodes.map((n) => {
    if (!n.parent) return nodeAt(main.indexOf(n), main.length, turn); const i = main.findIndex((m) => m.id === n.parent), kin = nodes.filter((x) => x.parent === n.parent), a = (Math.max(i, 0) / Math.max(main.length, 1)) * Math.PI * 2 + turn + (kin.indexOf(n) - (kin.length - 1) / 2) * 0.42; return [3.5 * Math.cos(a), 0, 3.5 * Math.sin(a)];
  });
}
/** Pushes overlapping labels apart vertically. Order is stable, so labels do not swap while moving. */
export function placeLabels(points: { x: number; y: number }[], w: number, h: number) {
  const out = points.map((p, i) => ({ i, x: p.x, y: p.y < -4 ? p.y - 18 - h : p.y + 20 })).sort((a, b) => a.y - b.y || a.i - b.i);
  for (let k = 1; k < out.length; k++) for (let j = 0; j < k; j++) { const a = out[j]!, b = out[k]!; if (Math.abs(a.x - b.x) < w && b.y - a.y < h) b.y = a.y + h; }
  return out.sort((a, b) => a.i - b.i);
}
export const canRender3d = () => { try { if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return false; const g = document.createElement('canvas').getContext('webgl2'); if (!g) return false; g.getExtension('WEBGL_lose_context')?.loseContext(); return true; } catch { return false; } };
