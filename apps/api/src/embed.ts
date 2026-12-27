import type { Ctx, Env } from './env';
import { aiOptIn, reserveUnits } from './ai';
import { all } from './util';
/** Meaning vectors for search. Text goes to the embedding model only after the owner agreed to AI, and every call counts against the same free allowance. */
export const embedReady = (e: Env) => e.AI_ENABLED === 'true' && !!e.AI && !!e.EMBED_MODEL && Number(e.EMBED_NEURONS_PER_M) > 0;
const BATCH = 20, CHARS = 1800, SCAN = 400;
type Table = 'chunks' | 'memories';
/** One signed byte per dimension keeps the ranking and makes a vector about 0.5 KB. */
export function pack(v: readonly number[]): string { const n = Math.sqrt(v.reduce((a, x) => a + x * x, 0)) || 1; let top = 0; for (const x of v) top = Math.max(top, Math.abs(x / n)); let s = ''; for (const x of v) s += String.fromCharCode(Math.round((x / n / (top || 1)) * 127) + 128); return btoa(s); }
export function cosine(a: string, b: string): number { const x = atob(a), y = atob(b); if (x.length !== y.length) return 0; let s = 0, p = 0, q = 0; for (let i = 0; i < x.length; i++) { const u = x.charCodeAt(i) - 128, v = y.charCodeAt(i) - 128; s += u * v; p += u * u; q += v * v; } return p && q ? s / Math.sqrt(p * q) : 0; }
export async function embed(c: Ctx, texts: string[]): Promise<string[] | null> {
  if (!texts.length) return []; const input = texts.slice(0, BATCH).map((t) => t.slice(0, CHARS)); if (!(await reserveUnits(c, Math.ceil((input.join('').length / 2) * (Number(c.env.EMBED_NEURONS_PER_M) / 1e6))))) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const out = (await Promise.race([c.env.AI!.run(c.env.EMBED_MODEL!, { text: input }), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('deadline')), Number(c.env.AI_DEADLINE_MS) || 8_000); })])) as { data?: unknown }, d = out?.data;
    return Array.isArray(d) && d.length === input.length && d.every((v) => Array.isArray(v) && v.length >= 64 && v.length <= 1536 && v.every((n) => typeof n === 'number' && Number.isFinite(n))) ? (d as number[][]).map(pack) : null;
  } catch { return null; } finally { if (timer !== undefined) clearTimeout(timer); }
}
/** Adds missing vectors, a bounded number at a time. Returns how many were added. */
export async function fillVectors(c: Ctx, owner: string, table: Table, max = BATCH): Promise<number> {
  const m = c.env.EMBED_MODEL!, rows = await all<{ id: string; text: string }>(c.db, table === 'chunks' ? "SELECT k.id, d.title || char(10) || k.text AS text FROM chunks k JOIN documents d ON d.id=k.document_id WHERE k.owner_id=? AND d.archived=0 AND (k.vec_model IS NULL OR k.vec_model<>?) LIMIT ?" : "SELECT id, title || char(10) || text AS text FROM memories WHERE owner_id=? AND (vec_model IS NULL OR vec_model<>?) ORDER BY at DESC LIMIT ?", owner, m, Math.min(max, BATCH));
  if (!rows.length) return 0; const v = await embed(c, rows.map((r) => r.text)); if (!v) return 0;
  await c.db.batch(rows.map((r, i) => c.db.prepare(`UPDATE ${table} SET vec=?, vec_model=? WHERE id=? AND owner_id=?`).bind(v[i]!, m, r.id, owner))); return rows.length;
}
/** Similarity of the question to everything this owner stored. Null when meaning search is off, so callers fall back to words. */
export async function similar(c: Ctx, owner: string, table: Table, text: string): Promise<Map<string, number> | null> {
  if (!embedReady(c.env) || !text.trim() || !(await aiOptIn(c, owner))) return null; await fillVectors(c, owner, table); const q = await embed(c, [text]); if (!q?.[0]) return null;
  const rows = await all<{ id: string; vec: string }>(c.db, table === 'chunks' ? 'SELECT k.id, k.vec FROM chunks k JOIN documents d ON d.id=k.document_id WHERE k.owner_id=? AND d.archived=0 AND k.vec_model=? LIMIT ?' : 'SELECT id, vec FROM memories WHERE owner_id=? AND vec_model=? ORDER BY at DESC LIMIT ?', owner, c.env.EMBED_MODEL!, SCAN);
  return new Map(rows.map((r) => [r.id, cosine(q[0]!, r.vec)]));
}
/** The scheduler finishes what a request left over, one owner at a time. */
export async function fillPending(c: Ctx) {
  if (!embedReady(c.env)) return; const m = c.env.EMBED_MODEL!;
  for (const t of ['chunks', 'memories'] as const) { const o = (await all<{ owner_id: string }>(c.db, `SELECT DISTINCT x.owner_id FROM ${t} x JOIN users u ON u.id=x.owner_id AND u.ai_opt_in=1 AND u.deleted_at IS NULL WHERE x.vec_model IS NULL OR x.vec_model<>? LIMIT 2`, m)); for (const { owner_id } of o) if (await aiOptIn(c, owner_id)) await fillVectors(c, owner_id, t); }
}
