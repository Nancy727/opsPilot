import { routes, type BodyOut, type ErrorCode, type PathParams, type QueryOut, type Res, type RouteDef, type RouteKey } from '@opspilot/contracts';
import { DAY, FRESH_LOGIN, LIMITS } from '@opspilot/domain';
import { Hono } from 'hono';
import { assertProductionSafe, type Ctx, type Deps, type Env } from './env';
import { bump, consume, COST, countRead, memoryLimit } from './quota';
import { HttpError, iso, one, random, readCapped, run, seal, sha256, unseal } from './util';

export interface H extends Ctx { owner: string; session: { hash: string; authTime: number; expiresAt: number }; req: Request; url: URL; ip: string }
type Handler<K extends RouteKey> = (c: H & { params: PathParams<K>; query: QueryOut<K>; body: BodyOut<K> }) => Promise<Res<K> | Paged<Res<K>> | Response>;
export type Handlers = { [K in RouteKey]?: Handler<K> };
export const handlers = <T extends Handlers>(h: T) => h;
export class Paged<T> { constructor(readonly data: T, readonly next: string | null) {} }
export const paged = <T>(data: T, next: string | null) => new Paged(data, next);
const MAX_BODY = 64 * 1024;
const origins = (e: Env) => e.APP_ORIGIN.split(',').map((s) => s.trim());

async function authenticate(c: Ctx, req: Request) {
  const t = /^Bearer ([A-Za-z0-9_-]{40,60})$/.exec(req.headers.get('authorization') ?? '')?.[1];
  const hash = t ? await sha256(t) : '';
  const s = t ? await one<{ owner_id: string; auth_time: number; expires_at: number }>(c.db, 'SELECT s.owner_id, s.auth_time, s.expires_at FROM sessions s JOIN users u ON u.id=s.owner_id AND u.deleted_at IS NULL WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>?', hash, c.now) : null;
  if (!s) throw new HttpError(401, 'unauthorized', 'Your session has ended. Sign in again.');
  return { owner: s.owner_id, session: { hash, authTime: s.auth_time, expiresAt: s.expires_at } };
}
async function readJson(req: Request): Promise<{ text: string; json: unknown }> {
  if (Number(req.headers.get('content-length')) > MAX_BODY) throw new HttpError(413, 'too_large', 'The request is larger than 64 KiB.');
  const { bytes, truncated } = await readCapped(req, MAX_BODY); if (truncated) throw new HttpError(413, 'too_large', 'The request is larger than 64 KiB.');
  const text = new TextDecoder().decode(bytes);
  if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) throw new HttpError(400, 'bad_request', 'Send JSON with content type application/json.');
  try { return { text, json: JSON.parse(text || '{}') as unknown }; } catch { throw new HttpError(400, 'bad_request', 'The request body is not valid JSON.'); }
}
function parse(def: RouteDef, part: 'body' | 'query', v: unknown) {
  const r = def[part]!.safeParse(v); if (r.success) return r.data;
  const fieldErrors: Record<string, string> = {};
  for (const i of r.error.issues) fieldErrors[i.path.join('.') || ('keys' in i ? String((i.keys as string[])[0]) : 'form')] ??= i.message;
  throw new HttpError(400, 'bad_request', 'Check the highlighted fields and try again.', { fieldErrors });
}
/** Replays the first response for a repeated key. Responses are encrypted because some hold one-time tokens. */
async function idempotent(c: H, key: string, text: string, status: number, f: () => Promise<unknown>): Promise<unknown> {
  const k = c.req.headers.get('idempotency-key') ?? '';
  if (!/^[\x21-\x7e]{8,100}$/.test(k)) throw new HttpError(400, 'idempotency_required', 'Send an Idempotency-Key header of 8 to 100 characters.');
  const kh = await sha256(`${key} ${c.url.pathname} ${k}`), bh = await sha256(text), ctx = `idem:${c.owner}:${kh}`;
  const won = await run(c.db, 'INSERT INTO idempotency (owner_id,key_hash,body_hash,expires_at) VALUES (?,?,?,?) ON CONFLICT (owner_id,key_hash) DO UPDATE SET body_hash=excluded.body_hash, status=NULL, response=NULL, expires_at=excluded.expires_at WHERE expires_at<?', c.owner, kh, bh, c.now + 120_000, c.now);
  if (!won) {
    const r = await one<{ body_hash: string; status: number | null; response: string | null }>(c.db, 'SELECT body_hash, status, response FROM idempotency WHERE owner_id=? AND key_hash=?', c.owner, kh);
    if (r && r.body_hash !== bh) throw new HttpError(409, 'conflict', 'This Idempotency-Key was already used with different content.');
    if (!r?.status || !r.response) throw new HttpError(409, 'conflict', 'The first request with this key is still running. Try again shortly.', { retryAfterSeconds: 2 });
    return JSON.parse(await unseal(c.env.DATA_ENCRYPTION_KEY, r.response, ctx));
  }
  try { const out = await f(); await run(c.db, 'UPDATE idempotency SET status=?, response=?, expires_at=? WHERE owner_id=? AND key_hash=?', status, await seal(c.env.DATA_ENCRYPTION_KEY, JSON.stringify(out ?? null), ctx), c.now + DAY, c.owner, kh); return out; }
  catch (e) { await run(c.db, 'DELETE FROM idempotency WHERE owner_id=? AND key_hash=?', c.owner, kh); throw e; }
}
export function createApp(h: Handlers, deps: Deps, opts: { production: boolean; checkResponses?: boolean }) {
  const app = new Hono<{ Bindings: Env }>();
  const secure = (r: Response, requestId: string) => { const s = new Response(r.body, r); for (const [k, v] of Object.entries({ 'x-request-id': requestId, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; frame-ancestors 'none'", 'strict-transport-security': 'max-age=31536000' })) if (!(k === 'content-security-policy' && s.headers.has(k))) s.headers.set(k, v); return s; };
  const fail = (e: unknown, requestId: string) => {
    const x = e instanceof HttpError ? e : new HttpError(503, 'internal' as ErrorCode, 'Something went wrong on our side. Nothing else is known yet. Try again shortly.');
    if (!(e instanceof HttpError)) console.error(JSON.stringify({ event: 'unhandled', requestId, name: (e as Error)?.name, message: opts.production ? undefined : String((e as Error)?.stack) }));
    return new Response(JSON.stringify({ error: { code: x.code, message: x.message, ...x.extra }, requestId }), { status: x.status, headers: { 'content-type': 'application/json', ...(x.extra.retryAfterSeconds ? { 'retry-after': String(x.extra.retryAfterSeconds) } : {}) } });
  };
  app.use('*', async (c, next) => {
    const id = random(9), o = c.req.header('origin'), allowed = !!o && origins(c.env).includes(o);
    c.set('requestId' as never, id as never);
    const cors = (r: Response) => { r.headers.append('vary', 'Origin'); if (allowed) { r.headers.set('access-control-allow-origin', o); r.headers.set('access-control-expose-headers', 'retry-after, x-request-id'); } return r; };
    if (opts.production) try { assertProductionSafe(c.env); } catch (e) { return cors(secure(fail(e, id), id)); }
    if (c.req.method === 'OPTIONS') { const r = cors(secure(new Response(null, { status: allowed ? 204 : 403 }), id)); if (allowed) { r.headers.set('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE'); r.headers.set('access-control-allow-headers', 'authorization, content-type, idempotency-key'); r.headers.set('access-control-max-age', '600'); } return r; }
    if (o && !allowed && !c.req.path.startsWith('/v1/hooks/')) return cors(secure(fail(new HttpError(403, 'forbidden', 'This origin is not allowed.'), id), id));
    await next(); const r = cors(secure(c.res, id)); c.res = undefined; c.res = r; return undefined;
  });
  app.notFound((c) => fail(new HttpError(404, 'not_found', 'No such route.'), c.get('requestId' as never) as string));
  app.onError((e, c) => fail(e, c.get('requestId' as never) as string));
  for (const [key, def] of Object.entries(routes) as [RouteKey, RouteDef][]) {
    const f = h[key] as ((c: unknown) => Promise<unknown>) | undefined; if (!f) throw new Error(`No handler for ${key}`);
    const [method, path] = key.split(' ') as [string, string];
    app.on([method], ['/v1' + path], async (hc) => {
      const requestId = hc.get('requestId' as never) as string, now = deps.now(), url = new URL(hc.req.url), ip = hc.req.header('cf-connecting-ip') ?? 'local';
      try {
        const base: Ctx = { env: hc.env, deps, db: hc.env.DB, now }; let owner = '', session: H['session'] = { hash: '', authTime: 0, expiresAt: 0 };
        if (def.auth === 'public' || def.auth === 'redirect') memoryLimit(`ip:${await sha256(ip)}`, now, 60);
        if (def.auth === 'owner') {
          ({ owner, session } = await authenticate(base, hc.req.raw));
          if (method === 'GET') { memoryLimit(`r:${owner}`, now, LIMITS.readsPerMinute); const w = countRead(base); if (w.length) hc.executionCtx.waitUntil(hc.env.DB.batch(w)); }
          else { await consume(base, 'mutation', owner, 60_000, LIMITS.mutationsPerMinute, 'You have made ten changes in the last minute. Wait a moment.'); hc.executionCtx.waitUntil(hc.env.DB.batch([bump(base, 'writes', COST.mutationWrites), bump(base, 'requests', 1)])); }
          if (def.fresh && now - session.authTime > FRESH_LOGIN) throw new HttpError(403, 'reauth_required', 'Sign in again to continue. This action needs a sign-in from the last ten minutes.');
        }
        const query = def.query ? parse(def, 'query', Object.fromEntries(url.searchParams)) : undefined, raw = def.body ? await readJson(hc.req.raw) : null, body = raw ? parse(def, 'body', raw.json) : undefined;
        const ctx = { ...base, owner, session, req: hc.req.raw, url, ip, params: hc.req.param(), query, body } as unknown as H;
        const out = def.idempotent ? await idempotent(ctx, key, raw ? raw.text : '', def.status, () => f(ctx)) : await f(ctx);
        if (out instanceof Response) return out;
        if (!def.response) return new Response(null, { status: def.status });
        const data = out instanceof Paged ? out.data : out, next = out instanceof Paged ? out.next : null;
        if (opts.checkResponses) { const r = def.response.safeParse(data); if (!r.success) throw new Error(`${key} broke its response contract: ${JSON.stringify(r.error.issues)}`); }
        return Response.json({ data, meta: { requestId, nextCursor: next, serverTime: iso(deps.now()) } }, { status: def.status });
      } catch (e) { return fail(e, requestId); }
    });
  }
  return app;
}
