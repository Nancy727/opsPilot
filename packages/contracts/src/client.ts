import { routes, type RouteKey, type BodyIn, type QueryIn, type Res, type PathParams, type RouteDef } from './routes';
import { errorBody } from './schemas';
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fieldErrors: Record<string, string> = {}, readonly retryAfterSeconds?: number, readonly requestId?: string) { super(message); this.name = 'ApiError'; }
}
type Opt<K, V> = V extends undefined ? { [k in K & string]?: undefined } : object extends V ? { [k in K & string]?: V } : { [k in K & string]: V };
export type CallArgs<K extends RouteKey> = { params: PathParams<K> } & Opt<'body', BodyIn<K>> & Opt<'query', QueryIn<K>> & { signal?: AbortSignal; idempotencyKey?: string };
export type Result<K extends RouteKey> = { data: Res<K>; nextCursor: string | null; serverTime: string | null };
export interface ClientOptions { origin: string; token: () => string | null; onUnauthorized?: () => void; fetch?: typeof fetch }

export function createClient(o: ClientOptions) {
  return async function call<K extends RouteKey>(key: K, ...rest: object extends PathParams<K> ? [args?: Omit<CallArgs<K>, 'params'>] : [args: CallArgs<K>]): Promise<Result<K>> {
    const def: RouteDef = routes[key], [method, path] = key.split(' ') as [string, string];
    const a = (rest[0] ?? {}) as { params?: Record<string, string>; body?: unknown; query?: Record<string, unknown>; signal?: AbortSignal; idempotencyKey?: string };
    const url = new URL('/v1' + path.replace(/:(\w+)/g, (_, n: string) => encodeURIComponent(a.params?.[n] ?? '')), o.origin);
    for (const [k, v] of Object.entries(a.query ?? {})) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    const headers: Record<string, string> = { accept: 'application/json' }, t = def.auth === 'owner' ? o.token() : null;
    if (t) headers.authorization = `Bearer ${t}`;
    if (def.body) headers['content-type'] = 'application/json';
    if (def.idempotent) headers['idempotency-key'] = a.idempotencyKey ?? crypto.randomUUID();
    let res: Response;
    try { res = await (o.fetch ?? fetch)(url, { method, headers, body: def.body ? JSON.stringify(a.body ?? {}) : null, signal: a.signal ?? null, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' } as RequestInit); }
    catch (e) { if ((e as Error).name === 'AbortError') throw e; throw new ApiError(0, 'network', 'The API could not be reached. Check your connection and try again.'); }
    if (res.status === 204) return { data: null as Res<K>, nextCursor: null, serverTime: null };
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const p = errorBody.safeParse(json);
      if (res.status === 401 && def.auth === 'owner' && p.data?.error.code !== 'reauth_required') o.onUnauthorized?.();
      if (p.success) throw new ApiError(res.status, p.data.error.code, p.data.error.message, p.data.error.fieldErrors, p.data.error.retryAfterSeconds, p.data.requestId);
      throw new ApiError(res.status, 'internal', 'The API returned an unexpected response.');
    }
    const j = json as { data: Res<K>; meta: { nextCursor: string | null; serverTime: string } };
    return { data: j.data, nextCursor: j.meta.nextCursor, serverTime: j.meta.serverTime };
  };
}
export type Client = ReturnType<typeof createClient>;
