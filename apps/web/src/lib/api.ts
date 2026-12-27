import { ApiError, createClient, routes, type BodyIn, type CallArgs, type PathParams, type QueryIn, type Res, type RouteDef, type RouteKey } from '@opspilot/contracts';
import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { announce, getToken, setToken } from './store';
export { ApiError };
const SET = import.meta.env.VITE_API_ORIGIN as string | undefined;
/** “same” means the API and the site share one address, as in the live deployment. */
export const API = SET === 'same' ? location.origin : SET || 'http://localhost:8787';
export const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, gcTime: 5 * 60_000, retry: (n, e) => n < 2 && (!(e instanceof ApiError) || e.status === 0 || e.status >= 500), refetchOnWindowFocus: true }, mutations: { retry: false } } });
export let expired = false;
export const call = createClient({ origin: API, token: getToken, onUnauthorized: () => { if (getToken()) { expired = true; setToken(null); queryClient.clear(); } } });
type Args<K extends RouteKey> = { params?: PathParams<K>; query?: QueryIn<K>; body?: BodyIn<K> };
export const keyOf = <K extends RouteKey>(k: K, a?: Args<K>) => [k, a?.params ?? null, a?.query ?? null] as const;
export function useGet<K extends RouteKey>(k: K, a: Args<K> = {}, o: { poll?: number | false; enabled?: boolean } = {}) {
  return useQuery({ queryKey: keyOf(k, a), queryFn: async ({ signal }) => (await (call as (k: RouteKey, a: unknown) => Promise<{ data: unknown }>)(k, { ...a, signal } as unknown as CallArgs<K>)).data as Res<K>, enabled: o.enabled ?? true,
    // Hidden tabs stop polling. Errors back off up to 16 times the interval.
    refetchInterval: (q) => (o.poll ? o.poll * 2 ** Math.min(4, q.state.fetchFailureCount) : false), refetchIntervalInBackground: false });
}
/** Reuses the idempotency key when the same request is sent again after a lost response. */
export function useSend<K extends RouteKey>(k: K, o: { done?: string; refresh?: RouteKey[]; onSuccess?: (d: Res<K>) => void } = {}) {
  const qc = useQueryClient(), last = useRef<{ body: string; key: string } | null>(null);
  return useMutation<Res<K>, ApiError, Args<K>>({
    mutationKey: [k],
    mutationFn: async (a) => {
      const body = JSON.stringify(a); if (last.current?.body !== body) last.current = { body, key: crypto.randomUUID() };
      const r = await (call as (k: RouteKey, a: unknown) => Promise<{ data: unknown }>)(k, { ...a, ...((routes[k] as RouteDef).idempotent ? { idempotencyKey: last.current.key } : {}) }); last.current = null; return r.data as Res<K>;
    },
    onSuccess: async (d) => { if (o.done) announce(o.done); await Promise.all((o.refresh ?? []).map((r) => qc.invalidateQueries({ queryKey: [r] }))); o.onSuccess?.(d); },
    onError: (e) => { if (e.status !== 0) last.current = null; announce(e.message); },
  });
}
