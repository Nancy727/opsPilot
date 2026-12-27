/** Local entry point: fixture GitHub, targets and channels with a movable clock. Not deployable. */
import { createWorker } from '../src/app';
import type { Env } from '../src/env';
import { resetMemoryLimits } from '../src/quota';
import { fixtureEnv, signedHook, World } from './fixtures';
import { localAi } from './local-ai';
const world = new World();
let worker: ReturnType<typeof createWorker> | null = null;
const page = (cb: string, state: string) => `<!doctype html><html lang="en"><title>Local sign-in stub</title><meta name="viewport" content="width=device-width"><body style="font:16px system-ui;max-width:32rem;margin:4rem auto;padding:0 1rem"><h1>Local sign-in stub</h1><p>This page exists only in the development build. It is not GitHub.</p><p><a href="${cb}?code=local-code&state=${state}">Continue as local-developer</a></p><p><a href="${cb}?error=access_denied&state=${state}">Cancel</a></p></body></html>`;
export default {
  async fetch(req: Request, raw: Env, x: ExecutionContext): Promise<Response> {
    if (raw.ENVIRONMENT !== 'local') return new Response('This build runs only with ENVIRONMENT=local.', { status: 500 });
    const env = { ...(await fixtureEnv(raw)), ...(await localAi(raw)) }, u = new URL(req.url), w = (worker ??= createWorker(world.deps(env.API_ORIGIN), { production: false, checkResponses: true }));
    if (!u.pathname.startsWith('/dev/')) return w.fetch(req, env, x);
    if (u.pathname === '/dev/github/login/oauth/authorize') { const s = u.searchParams.get('state') ?? ''; return /^[\w-]+$/.test(s) ? new Response(page(`${env.API_ORIGIN}/v1/auth/github/callback`, s), { headers: { 'content-type': 'text/html' } }) : new Response('Bad state', { status: 400 }); }
    const inst = /^\/dev\/github\/apps\/fixture-(read|retry|fix)\/installations\/new$/.exec(u.pathname);
    if (inst) return Response.redirect(`${env.API_ORIGIN}/v1/integrations/github/callback?installation_id=${{ read: 77, retry: 78, fix: 79 }[inst[1] as 'read']}&code=local-code&state=${u.searchParams.get('state')}`, 302);
    if (req.method !== 'POST') return Response.json({ now: new Date(world.now()).toISOString(), messages: world.messages, rerunCalls: world.github.rerunCalls });
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (u.pathname === '/dev/target') { const { host, real, ...t } = b as { host: string; real?: string }; if (real) { if (!/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(real)) return new Response('Only this computer', { status: 400 }); world.real.set(host, real); return Response.json({ host, real }); } Object.assign(world.target(host), t); return Response.json(world.target(host)); }
    if (u.pathname === '/dev/advance') { for (let i = 0; i < Math.min(600, Number(b.minutes) || 1); i++) { world.offset += 60_000 - (world.now() % 60_000); await w.scheduled(world.now(), env); } resetMemoryLimits(); return Response.json({ now: new Date(world.now()).toISOString() }); }
    if (u.pathname === '/dev/tick') { await w.scheduled(Math.floor(world.now() / 60_000) * 60_000, env); return Response.json({ now: new Date(world.now()).toISOString() }); }
    if (u.pathname === '/dev/hook') return w.fetch(await signedHook(env.API_ORIGIN, String(b.event), b.payload), env, x);
    if (u.pathname === '/dev/github/state') { Object.assign(world.github, b); return Response.json(world.github); }
    if (u.pathname === '/dev/code/state') { Object.assign(world.code, b); return Response.json(world.code); }
    return new Response('Unknown fixture route', { status: 404 });
  },
  async scheduled(e: ScheduledController, raw: Env) { if (raw.ENVIRONMENT === 'local') await (worker ??= createWorker(world.deps(raw.API_ORIGIN), { production: false })).scheduled(Math.max(e.scheduledTime, world.now()), { ...(await fixtureEnv(raw)), ...(await localAi(raw)) }); },
} satisfies ExportedHandler<Env>;
