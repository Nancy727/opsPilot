export interface Box { x: number; y: number; w: number; h: number }
export type Side = 'right' | 'left' | 'below' | 'above' | 'corner';
export const over = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** Small controls usually have neighbours on the same row, so Buddy prefers to sit under or over those. */
/** Where Buddy should hover: beside the target, inside the window, covering as little of it, of the chat and of the controls next to it as possible. */
export function place(target: Box, me: { w: number; h: number }, win: { w: number; h: number }, avoid: Box | null, prev?: Side, near: readonly Box[] = []): Box & { side: Side } {
  const gap = 14, m = 6, top = Math.max(0, target.y), bottom = Math.min(win.h, target.y + target.h), cx = target.x + target.w / 2 - me.w / 2, cy = (top + bottom) / 2 - me.h / 2;
  const spots: [Side, number, number][] = [['right', target.x + target.w + gap, cy], ['left', target.x - me.w - gap, cy], ['below', cx, target.y + target.h + gap], ['above', cx, target.y - me.h - gap], ['below', target.x - me.w - 16, target.y + target.h + gap], ['below', target.x + target.w + 4, target.y + target.h + gap], ['corner', target.x + target.w - me.w - 4, bottom - me.h - 4]];
  const all = spots.map(([side, x, y], i) => { const b = { x: Math.max(m, Math.min(win.w - me.w - m, x)), y: Math.max(m, Math.min(win.h - me.h - m, y)), w: me.w, h: me.h }; return { ...b, side, cost: over(b, target) * (side === 'corner' ? 0.6 : target.h < 80 ? 8 : 1) + (avoid ? over(b, avoid) * (target.h < 80 ? 1.2 : 4) : 0) + near.reduce((n, x) => n + over(b, x) * 6, 0) + i * 20 + (target.h < 80 && (side === 'right' || side === 'left') ? 400 : 0) - (side === prev ? 900 : 0) }; });
  const { cost: _c, ...best } = all.reduce((a, b) => (b.cost < a.cost ? b : a)); return best;
}
