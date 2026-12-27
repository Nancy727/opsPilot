import { AI_CONSENT } from '@opspilot/contracts';
import { HOUR, MINUTE, safeReturnPath } from '@opspilot/domain';
import type { H } from './router';
import { handlers } from './router';
import { embedReady } from './embed';
import { aiOptIn } from './ai';
import { aiReady, suffixes, type Ctx } from './env';
import { appConfig, exchangeCode, gh } from './github';
import { all, audit, b64u, HttpError, iso, newId, one, random, run, safeEqual, sha256 } from './util';
const COOKIE = '__Host-opspilot_flow', SESSION = 8 * HOUR;
const appOrigin = (c: Ctx) => c.env.APP_ORIGIN.split(',')[0]!.trim();
export const redirect = (location: string, cookie?: string) => new Response(null, { status: 302, headers: { location, ...(cookie ? { 'set-cookie': cookie } : {}) } });
const clear = `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;
const failed = (c: Ctx, reason: string) => redirect(`${appOrigin(c)}/auth/complete#error=${reason}`, clear);
async function meDto(c: H) {
  const u = (await one<{ id: string; login: string; ai_opt_in: number; alert_label: 'alias' | 'service' }>(c.db, 'SELECT * FROM users WHERE id=?', c.owner))!, enc = !!c.env.DATA_ENCRYPTION_KEY;
  return { id: u.id, login: u.login, preferences: { aiOptIn: await aiOptIn(c, c.owner), alertLabel: u.alert_label }, authenticatedAt: iso(c.session.authTime), sessionExpiresAt: iso(c.session.expiresAt), capabilities: { ai: aiReady(c.env), aiRunsOn: aiReady(c.env) ? (c.env.AI_LOCAL === 'true' ? ('this_computer' as const) : ('cloudflare' as const)) : null, meaningSearch: embedReady(c.env), github: !!appConfig(c, 'github'), githubRetry: c.env.ACTIONS_ENABLED === 'true' && !!appConfig(c, 'github_retry'), githubFix: c.env.FIXES_ENABLED === 'true' && !!appConfig(c, 'github_fix'), telegram: enc && !!c.env.TELEGRAM_BOT_TOKEN && !!c.env.TELEGRAM_WEBHOOK_SECRET, discord: enc, hostSuffixes: suffixes(c.env) } };
}
export const accountHandlers = handlers({
  'GET /health': async () => ({ status: 'ok' as const }),
  'GET /auth/github/start': async (c) => {
    if (!c.env.GITHUB_CLIENT_ID || !c.env.GITHUB_CLIENT_SECRET) return failed(c, 'not_configured');
    const state = random(32), verifier = random(48), browser = random(32);
    await run(c.db, "INSERT INTO auth_flows (id,kind,secret_hash,provider_verifier,client_challenge,browser_hash,return_to,expires_at,created_at) VALUES (?,'login',?,?,?,?,?,?,?)", newId(), await sha256(state), verifier, c.query.challenge, await sha256(browser), safeReturnPath(c.query.returnTo), c.now + 10 * MINUTE, c.now);
    const u = new URL(`${c.deps.githubWeb}/login/oauth/authorize`);
    // No scope is requested: the public profile already contains the numeric identity.
    u.search = new URLSearchParams({ client_id: c.env.GITHUB_CLIENT_ID, redirect_uri: `${c.env.API_ORIGIN}/v1/auth/github/callback`, state, code_challenge: b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))), code_challenge_method: 'S256' }).toString();
    return redirect(u.href, `${COOKIE}=${browser}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600`);
  },
  'GET /auth/github/callback': async (c) => {
    const q = c.url.searchParams, state = q.get('state') ?? '', browser = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]+)`).exec(c.req.headers.get('cookie') ?? '')?.[1] ?? '';
    // One conditional update consumes the state, so a replay finds nothing.
    const f = await c.db.prepare("UPDATE auth_flows SET consumed_at=? WHERE secret_hash=? AND kind='login' AND consumed_at IS NULL AND expires_at>? RETURNING provider_verifier, client_challenge, browser_hash, return_to").bind(c.now, await sha256(state), c.now).first<{ provider_verifier: string; client_challenge: string; browser_hash: string; return_to: string }>();
    if (!f || !browser || !(await safeEqual(await sha256(browser), f.browser_hash))) return failed(c, 'expired');
    if (q.get('error')) return failed(c, 'cancelled');
    const token = await exchangeCode(c, c.env.GITHUB_CLIENT_ID!, c.env.GITHUB_CLIENT_SECRET!, q.get('code') ?? '', f.provider_verifier, `${c.env.API_ORIGIN}/v1/auth/github/callback`);
    if (!token) return failed(c, 'provider');
    let who: { id: number; login: string };
    try { who = (await gh<{ id: number; login: string }>(c, '/user', token)).data; } catch { return failed(c, 'provider'); }
    if (!Number.isSafeInteger(who?.id)) return failed(c, 'provider');
    const u = (await c.db.prepare('INSERT INTO users (id,github_id,login,created_at,updated_at) VALUES (?,?,?,?,?) ON CONFLICT (github_id) DO UPDATE SET login=excluded.login, updated_at=excluded.updated_at RETURNING id').bind(newId(), String(who.id), String(who.login).slice(0, 60), c.now, c.now).first<{ id: string }>())!;
    const handoff = random(32);
    await run(c.db, "INSERT INTO auth_flows (id,kind,secret_hash,client_challenge,owner_id,expires_at,created_at) VALUES (?,'handoff',?,?,?,?,?)", newId(), await sha256(handoff), f.client_challenge, u.id, c.now + MINUTE, c.now);
    return redirect(`${appOrigin(c)}/auth/complete#handoff=${handoff}&returnTo=${encodeURIComponent(f.return_to)}`, clear);
  },
  'POST /auth/exchange': async (c) => {
    const f = await c.db.prepare("UPDATE auth_flows SET consumed_at=? WHERE secret_hash=? AND kind='handoff' AND consumed_at IS NULL AND expires_at>? RETURNING client_challenge, owner_id").bind(c.now, await sha256(c.body.handoff), c.now).first<{ client_challenge: string; owner_id: string }>();
    if (!f || !(await safeEqual(await sha256(c.body.verifier), f.client_challenge))) throw new HttpError(401, 'unauthorized', 'This sign-in link expired or was already used. Start again.');
    const token = random(32); await run(c.db, 'INSERT INTO sessions (token_hash,owner_id,auth_time,expires_at,created_at) VALUES (?,?,?,?,?)', await sha256(token), f.owner_id, c.now, c.now + SESSION, c.now);
    return { token, expiresAt: iso(c.now + SESSION) };
  },
  'GET /me': meDto,
  'PATCH /me': async (c) => {
    const b = c.body; if (b.aiOptIn && b.consentVersion !== AI_CONSENT) throw new HttpError(400, 'bad_request', 'Read the current AI disclosure in Settings and turn it on there.', { fieldErrors: { consentVersion: 'Not the current version' } });
    await run(c.db, 'UPDATE users SET ai_opt_in=COALESCE(?,ai_opt_in), alert_label=COALESCE(?,alert_label), consent_version=COALESCE(?,consent_version), updated_at=? WHERE id=?', b.aiOptIn === undefined ? null : +b.aiOptIn, b.alertLabel ?? null, b.consentVersion ?? null, c.now, c.owner); return meDto(c);
  },
  'POST /logout': async (c) => { await run(c.db, 'UPDATE sessions SET revoked_at=? WHERE token_hash=?', c.now, c.session.hash); return null; },
  'POST /me/revoke-sessions': async (c) => { await c.db.batch([c.db.prepare('UPDATE sessions SET revoked_at=? WHERE owner_id=? AND revoked_at IS NULL').bind(c.now, c.owner), audit(c.db, c.owner, c.owner, 'sessions.revoke_all', c.owner, 'ok', c.now)]); return null; },
  'DELETE /me': async (c) => {
    // Access, publication, alerts and pending actions end in this batch. Rows are purged by the scheduler.
    await c.db.batch([
      c.db.prepare("UPDATE users SET deleted_at=?, github_id='deleted:'||id, login='deleted' WHERE id=?").bind(c.now, c.owner), c.db.prepare('UPDATE sessions SET revoked_at=? WHERE owner_id=?').bind(c.now, c.owner), c.db.prepare('DELETE FROM status_pages WHERE owner_id=?').bind(c.owner),
      c.db.prepare('UPDATE integrations SET revoked_at=? WHERE owner_id=? AND revoked_at IS NULL').bind(c.now, c.owner), c.db.prepare('UPDATE fix_apps SET revoked_at=? WHERE owner_id=? AND revoked_at IS NULL').bind(c.now, c.owner), c.db.prepare('DELETE FROM connectors WHERE owner_id=?').bind(c.owner), c.db.prepare("UPDATE pipeline_actions SET state='cancelled' WHERE owner_id=? AND state IN ('proposed','approved')").bind(c.owner), c.db.prepare("UPDATE fixes SET approval_hash=NULL WHERE owner_id=?").bind(c.owner),
      c.db.prepare("UPDATE channels SET state='revoked', encrypted_destination=NULL, pairing_hash=NULL WHERE owner_id=?").bind(c.owner), c.db.prepare("UPDATE outbox SET state='cancelled' WHERE owner_id=? AND state IN ('pending','sending')").bind(c.owner),
      c.db.prepare("UPDATE actions SET state='cancelled' WHERE owner_id=? AND state='proposed'").bind(c.owner), c.db.prepare('UPDATE monitors SET paused=1, bucket=NULL, verified_until=NULL WHERE owner_id=?').bind(c.owner), c.db.prepare('DELETE FROM idempotency WHERE owner_id=?').bind(c.owner), c.db.prepare('DELETE FROM auth_flows WHERE owner_id=?').bind(c.owner),
    ]); return null;
  },
  'GET /me/export': async (c) => {
    const t: [string, string][] = [['monitors', 'id,name,environment,url,expected,marker,status,latency_budget_ms,created_at'], ['dependencies', 'source_id,target_id'], ['checks', 'id,monitor_id,slot,kind,result,code,latency_ms,reason'], ['daily_rollups', 'monitor_id,day,expected,known,ok,histogram,incident_minutes'], ['incidents', 'id,monitor_id,lifecycle,severity,fingerprint,summary,first_bad_at,detected_at,acknowledged_at,recovered_at,confirmed_at,cause'], ['events', 'incident_id,type,actor,text,at'], ['evidence', 'id,incident_id,kind,safe_excerpt,at'], ['diagnoses', 'incident_id,engine,validated_json,created_at'], ['documents', 'id,title,body,origin,verified,archived,created_at,updated_at'], ['boards', 'id,name,created_at'], ['pins', 'board_id,resource_type,resource_id,sort_order'], ['deployments', 'environment,branch,sha,state,observed_at'], ['workflow_runs', 'run_id,workflow,branch,sha,status,conclusion,observed_at'], ['maintenance', 'monitor_id,start_at,end_at,message'], ['connectors', 'kind,name,sources,last_seen_at,created_at'], ['links', 'kind,key,monitor_id'], ['pipeline_runs', 'id,provider,source,name,branch,sha,status,conclusion,started_at,finished_at'], ['analyses', 'run_id,attempt,stage,step,error_text,excerpt,result,created_at'], ['fixes', 'run_id,engine,title,rationale,repo,branch,hunks,state,pr_url,created_at'], ['pipeline_actions', 'run_id,kind,state,history,created_at'], ['containers', 'name,image,state,health,restarts,exit_code,observed_at'], ['metrics', 'label,query,unit,points'], ['alerts', 'name,summary,severity,state,starts_at,ends_at'], ['memories', 'kind,title,text,resolved,at'], ['conversations', 'title,messages,updated_at'], ['public_services', 'monitor_id,alias'], ['public_updates', 'public_text,state,created_at'], ['actions', 'incident_id,repo,run_id,sha,workflow,state,history,created_at'], ['channels', 'provider,label,state,created_at'], ['audit', 'event,subject,result,at']];
    const out: Record<string, unknown> = { exportedAt: iso(c.now), format: 'opspilot-export-1', note: 'Times are UTC epoch milliseconds. Credentials are not included.', account: await one(c.db, 'SELECT login, ai_opt_in, alert_label, created_at FROM users WHERE id=?', c.owner) }, truncated: string[] = [];
    for (const [n, cols] of t) { const r = await all(c.db, `SELECT ${cols} FROM ${n} WHERE owner_id=? LIMIT 6501`, c.owner); if (r.length > 6500) { r.pop(); truncated.push(n); } out[n] = r; }
    return { ...out, truncated };
  },
});
