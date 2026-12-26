import type { ErrorCode } from '@opspilot/contracts';
export class HttpError extends Error { constructor(readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 503, readonly code: ErrorCode, message: string, readonly extra: { fieldErrors?: Record<string, string>; retryAfterSeconds?: number } = {}) { super(message); } }
export const notFound = () => new HttpError(404, 'not_found', 'This item does not exist or is not in your workspace.');
export const conflict = (m = 'This item changed since you loaded it. Reload and try again.') => new HttpError(409, 'conflict', m);
export const iso = (t: number) => new Date(t).toISOString();
export const isoN = (t: number | null | undefined) => (t === null || t === undefined ? null : iso(t));
export const hm = (t: number) => iso(t).slice(0, 16).replace('T', ' ') + ' UTC';

const enc = new TextEncoder();
export const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export const random = (bytes = 16) => b64u(crypto.getRandomValues(new Uint8Array(bytes)));
export const newId = () => random(16);
export const sha256 = async (s: string) => b64u(await crypto.subtle.digest('SHA-256', enc.encode(s)));
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const p = new Uint8Array(x), q = new Uint8Array(y); let d = 0;
  for (let i = 0; i < p.length; i++) d |= p[i]! ^ q[i]!;
  return d === 0;
}
export async function hmacHex(secret: string, body: ArrayBuffer): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, body))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function dataKey(raw: string | undefined) {
  const b = raw ? unb64(raw) : new Uint8Array();
  if (b.length !== 32) throw new HttpError(503, 'not_configured', 'The operator has not configured data encryption.');
  return crypto.subtle.importKey('raw', b, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
/** AES-256-GCM from WebCrypto. The context string is authenticated, so ciphertext cannot move between owners. */
export async function seal(key: string | undefined, plain: string, context: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(context) }, await dataKey(key), enc.encode(plain));
  return `${b64u(iv)}.${b64u(c)}`;
}
export async function unseal(key: string | undefined, sealed: string, context: string) {
  const [iv, c] = sealed.split('.') as [string, string];
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: enc.encode(context) }, await dataKey(key), unb64(c)));
}
/** Reads at most `max` bytes, then cancels the stream. */
export async function readCapped(res: Response | Request, max: number): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const r = res.body?.getReader(); if (!r) return { bytes: new Uint8Array(), truncated: false };
  const out = new Uint8Array(max); let n = 0, truncated = false;
  for (;;) {
    const { done, value } = await r.read(); if (done) break;
    const v = value as Uint8Array, take = Math.min(v.length, max - n); out.set(v.subarray(0, take), n); n += take;
    if (take < v.length || n >= max) { truncated = take < v.length; if (!truncated) truncated = !(await r.read()).done; await r.cancel().catch(() => {}); break; }
  }
  return { bytes: out.subarray(0, n), truncated };
}
export const isUnique = (e: unknown) => /UNIQUE constraint failed/i.test(String((e as Error)?.message));
export const isGuard = (e: unknown) => /constraint failed/i.test(String((e as Error)?.message));
type P = string | number | null;
export const one = <T>(db: D1Database, sql: string, ...a: P[]) => db.prepare(sql).bind(...a).first<T>();
export const all = async <T>(db: D1Database, sql: string, ...a: P[]) => (await db.prepare(sql).bind(...a).all<T>()).results;
export const run = async (db: D1Database, sql: string, ...a: P[]) => (await db.prepare(sql).bind(...a).run()).meta.changes;
export const cursorOf = (t: number, id: string) => b64u(enc.encode(`${t}|${id}`));
export function readCursor(c: string | undefined): [number, string] {
  if (!c) return [Number.MAX_SAFE_INTEGER, '~'];
  try { const [t, id] = new TextDecoder().decode(unb64(c)).split('|') as [string, string]; if (Number.isSafeInteger(Number(t)) && id !== undefined) return [Number(t), id]; } catch { /* fall through */ }
  throw new HttpError(400, 'bad_request', 'The page cursor is not valid.');
}
export function paginate<T>(rows: T[], limit: number, key: (r: T) => [number, string]) {
  const more = rows.length > limit, items = rows.slice(0, limit), last = items[items.length - 1];
  return { items, next: more && last ? cursorOf(...key(last)) : null };
}
export const audit = (db: D1Database, owner: string, actor: string, event: string, subject: string, result: string, at: number) => db.prepare('INSERT INTO audit (id, owner_id, actor, event, subject, result, at) VALUES (?,?,?,?,?,?,?)').bind(newId(), owner, actor, event, subject, result, at);
