export interface AiBinding { run(model: string, input: unknown): Promise<unknown> }
export interface Env {
  DB: D1Database; AI?: AiBinding;
  ENVIRONMENT: string; APP_ORIGIN: string; API_ORIGIN: string; MONITOR_CAP?: string; AI_ENABLED?: string; AI_MODEL?: string; ALLOWED_HOST_SUFFIXES?: string; ACTIONS_ENABLED?: string; ABUSE_CONTACT?: string; RETRY_ALLOWLIST?: string;
  GITHUB_CLIENT_ID?: string; GITHUB_CLIENT_SECRET?: string;
  GITHUB_APP_ID?: string; GITHUB_APP_SLUG?: string; GITHUB_APP_CLIENT_ID?: string; GITHUB_APP_CLIENT_SECRET?: string; GITHUB_APP_PRIVATE_KEY?: string; GITHUB_WEBHOOK_SECRET?: string;
  GITHUB_RETRY_APP_ID?: string; GITHUB_RETRY_APP_SLUG?: string; GITHUB_RETRY_APP_CLIENT_ID?: string; GITHUB_RETRY_APP_CLIENT_SECRET?: string; GITHUB_RETRY_APP_PRIVATE_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string; TELEGRAM_BOT_USERNAME?: string; TELEGRAM_WEBHOOK_SECRET?: string; DATA_ENCRYPTION_KEY?: string;
  LOCAL_AUTH?: string; FIXTURE_TRANSPORT?: string;
}
/** Transport and clock are injected so tests and the local build never touch real providers. */
export interface Deps { fetch: typeof fetch; now: () => number; githubWeb: string; githubApi: string; telegramApi: string }
export interface Ctx { env: Env; deps: Deps; db: D1Database; now: number }
export const productionDeps: Deps = { fetch: (i, o) => fetch(i, o), now: () => Date.now(), githubWeb: 'https://github.com', githubApi: 'https://api.github.com', telegramApi: 'https://api.telegram.org' };
export const suffixes = (e: Env) => (e.ALLOWED_HOST_SUFFIXES || 'vercel.app,onrender.com,netlify.app').split(',').map((s) => s.trim()).filter((s) => ['vercel.app', 'onrender.com', 'netlify.app'].includes(s));
export const monitorCap = (e: Env) => Math.max(1, Math.min(50, Number(e.MONITOR_CAP) || 10));
/** The production entry point refuses to run with development switches present. */
export function assertProductionSafe(e: Env) {
  if (e.LOCAL_AUTH || e.FIXTURE_TRANSPORT) throw new Error('Development authentication or fixtures are configured on a production build');
  if (e.ENVIRONMENT === 'local') throw new Error('ENVIRONMENT=local is only valid with the development entry point');
}
