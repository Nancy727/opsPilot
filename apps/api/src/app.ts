import type { Deps, Env } from './env';
import { accountHandlers } from './handlers-account';
import { incidentHandlers } from './handlers-incidents';
import { monitorHandlers } from './handlers-monitors';
import { workspaceHandlers } from './handlers-workspace';
import { createApp } from './router';
import { tick } from './scheduler';
export const allHandlers = { ...accountHandlers, ...monitorHandlers, ...incidentHandlers, ...workspaceHandlers };
export function createWorker(deps: Deps, opts: { production: boolean; checkResponses?: boolean }) {
  const app = createApp(allHandlers, deps, opts);
  return { app, fetch: (r: Request, e: Env, x: ExecutionContext) => app.fetch(r, e, x), scheduled: (at: number, e: Env) => tick(e, deps, at) };
}
