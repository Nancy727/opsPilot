import { availability, DAY, DISCORD_WEBHOOK, displayStatus, floorDay, HOUR, isReservedSlug, MINUTE, staleAfter, within } from '@opspilot/domain';
import type { Board, Integration, Pin } from '@opspilot/contracts';
import { type Ctx } from './env';
import { allowlist, exchangeCode, gh, installationToken, PERMISSIONS, ProviderError, requireApp, type AppKind } from './github';
import { settle, type ActionRow } from './actions';
import { redirect } from './handlers-account';
import { monitorRow, qs, rollups } from './dto';
import { insertEvent, insertEvidence, type IncidentRow, type MonitorRow } from './monitoring';
import { dispatch } from './notify';
import { cadence, consume } from './quota';
import { handlers, paged, type H } from './router';
import { dayStats } from './scheduler';
import { isFailed, markFixed, upsertRun } from './pipelines';
import { settleReruns } from './reruns';
import { all, audit, conflict, hm, hmacHex, HttpError, iso, isoN, isUnique, newId, notFound, one, paginate, random, readCapped, readCursor, run, safeEqual, seal, sha256 } from './util';

/* Boards */
const TABLE = { monitor: 'monitors', incident: 'incidents', document: 'documents', deployment: 'deployments' } as const;
interface BoardRow { id: string; name: string; version: number; created_at: number }
async function boards(c: H, id?: string): Promise<Board[]> {
  const b = await all<BoardRow>(c.db, `SELECT * FROM boards WHERE owner_id=?${id ? ' AND id=?' : ''} ORDER BY created_at, id LIMIT 50`, c.owner, ...(id ? [id] : []));
  // Pins to expired or deleted records are hidden here.
  const p = await all<{ board_id: string; resource_type: Pin['resourceType']; resource_id: string }>(c.db, `SELECT board_id, resource_type, resource_id FROM pins p WHERE owner_id=?${id ? ' AND board_id=?' : ''} AND (${Object.entries(TABLE).map(([k, t]) => `(resource_type='${k}' AND EXISTS (SELECT 1 FROM ${t} x WHERE x.id=p.resource_id AND x.owner_id=p.owner_id))`).join(' OR ')}) ORDER BY sort_order`, c.owner, ...(id ? [id] : []));
  return b.map((x) => ({ id: x.id, name: x.name, version: x.version, createdAt: iso(x.created_at), pins: p.filter((y) => y.board_id === x.id).map((y) => ({ resourceType: y.resource_type, resourceId: y.resource_id })) }));
}
const board = async (c: H, id: string) => { const b = (await boards(c, id))[0]; if (!b) throw notFound(); return b; };

/* Integrations */
async function integrations(c: H, id?: string): Promise<Integration[]> {
  const i = await all<{ id: string; provider: AppKind; account: string; permissions: string; revoked_at: number | null; created_at: number }>(c.db, `SELECT * FROM integrations WHERE owner_id=?${id ? ' AND id=?' : ' AND revoked_at IS NULL'} ORDER BY created_at`, c.owner, ...(id ? [id] : [])), al = new Set(allowlist(c).map((a) => a.repo.toLowerCase()));
  const r = await all<{ id: string; integration_id: string; repo_id: string; full_name: string; private: number; monitor_id: string | null }>(c.db, 'SELECT * FROM repositories WHERE owner_id=? ORDER BY full_name LIMIT 200', c.owner);
  const fx = (await all<{ id: string; account: string; permissions: string; repositories: string; revoked_at: number | null; created_at: number }>(c.db, `SELECT * FROM fix_apps WHERE owner_id=?${id ? ' AND id=?' : ' AND revoked_at IS NULL'}`, c.owner, ...(id ? [id] : []))).map((x): Integration => ({ id: x.id, provider: 'github_fix', account: x.account, permissions: Object.entries(JSON.parse(x.permissions) as Record<string, string>).map(([k, v]) => `${k}: ${v}`), revoked: !!x.revoked_at, createdAt: iso(x.created_at), repositories: (JSON.parse(x.repositories) as { repoId: string; fullName: string; private: boolean }[]).map((y) => ({ id: `fixrepo-${y.repoId}`, ...y, monitorId: null, retryAllowed: false })) }));
  return [...i.map((x) => ({ id: x.id, provider: x.provider, account: x.account, permissions: Object.entries(JSON.parse(x.permissions) as Record<string, string>).map(([k, v]) => `${k}: ${v}`), revoked: !!x.revoked_at, createdAt: iso(x.created_at), repositories: r.filter((y) => y.integration_id === x.id).map((y) => ({ id: y.id, repoId: y.repo_id, fullName: y.full_name, private: !!y.private, monitorId: y.monitor_id, retryAllowed: x.provider === 'github_retry' && !y.private && al.has(y.full_name.toLowerCase()) })) })), ...fx];
}
interface GhRepo { id: number; full_name: string; private: boolean }
const listRepos = async (c: Ctx, kind: AppKind, inst: string) => (await gh<{ repositories: GhRepo[] }>(c, '/installation/repositories?per_page=100', await installationToken(c, kind, inst, [], { metadata: 'read' }))).data.repositories;

/* Channels */
interface ChannelRow { id: string; provider: 'telegram' | 'discord'; label: string; state: 'pairing' | 'awaiting_confirmation' | 'active' | 'disabled' | 'revoked'; created_at: number; pairing_expires_at: number | null }
async function channels(c: H, id?: string) {
  const r = await all<ChannelRow & { ls: string | null; la: number | null }>(c.db, `SELECT ch.*, (SELECT state FROM outbox o WHERE o.channel_id=ch.id ORDER BY updated_at DESC LIMIT 1) AS ls, (SELECT MAX(updated_at) FROM outbox o WHERE o.channel_id=ch.id) AS la FROM channels ch WHERE owner_id=?${id ? ' AND id=?' : " AND state<>'revoked'"} ORDER BY created_at LIMIT 10`, c.owner, ...(id ? [id] : []));
  return r.map((x) => ({ id: x.id, provider: x.provider, label: x.label, state: x.state, createdAt: iso(x.created_at), lastDelivery: x.ls && x.la ? { state: x.ls, at: iso(x.la) } : null }));
}
const channel = async (c: H, id: string) => { const x = (await channels(c, id))[0]; if (!x || x.state === 'revoked') throw notFound(); return x; };
interface OutRow { id: string; event_type: string; state: 'pending' | 'sending' | 'sent' | 'failed' | 'cancelled'; attempt: number; last_error: string | null; next_at: number | null; updated_at: number }
const outDto = (o: OutRow) => ({ id: o.id, event: o.event_type, state: o.state, attempts: o.attempt, lastError: o.last_error, nextAt: o.state === 'pending' ? isoN(o.next_at) : null, updatedAt: iso(o.updated_at) });

/* Status page */
async function statusPage(c: H) {
  const p = await one<{ id: string; slug: string; title: string; published: number }>(c.db, 'SELECT * FROM status_pages WHERE owner_id=?', c.owner); if (!p) return { slug: null, title: 'Service status', published: false, services: [], updates: [] };
  const [s, u] = await Promise.all([all<{ monitor_id: string; alias: string }>(c.db, 'SELECT monitor_id, alias FROM public_services WHERE page_id=? ORDER BY sort_order', p.id), all<{ id: string; public_text: string; state: 'notice'; created_at: number }>(c.db, 'SELECT * FROM public_updates WHERE page_id=? ORDER BY created_at DESC LIMIT 50', p.id)]);
  return { slug: p.slug, title: p.title, published: !!p.published, services: s.map((x) => ({ monitorId: x.monitor_id, alias: x.alias })), updates: u.map((x) => ({ id: x.id, text: x.public_text, state: x.state, at: iso(x.created_at) })) };
}
const setPublished = async (c: H, v: 0 | 1) => {
  if (v && !(await one(c.db, 'SELECT 1 AS x FROM public_services s JOIN status_pages p ON p.id=s.page_id WHERE p.owner_id=? LIMIT 1', c.owner))) throw new HttpError(422, 'bad_request', 'Save an address and at least one service first.');
  await c.db.batch([c.db.prepare('UPDATE status_pages SET published=?, updated_at=? WHERE owner_id=?').bind(v, c.now, c.owner), audit(c.db, c.owner, c.owner, v ? 'status.publish' : 'status.unpublish', c.owner, 'ok', c.now)]); return statusPage(c);
};
const accepted = () => new Response(null, { status: 202 });

export const workspaceHandlers = handlers({
  'GET /boards': (c) => boards(c),
  'POST /boards': async (c) => { const id = newId(); if (!(await run(c.db, 'INSERT INTO boards (id,owner_id,name,created_at,updated_at) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM boards WHERE owner_id=?)<20', id, c.owner, c.body.name, c.now, c.now, c.owner))) throw new HttpError(429, 'quota_exceeded', 'The limit is 20 boards.'); return board(c, id); },
  'PATCH /boards/:id': async (c) => { await board(c, c.params.id); if (!(await run(c.db, 'UPDATE boards SET name=?, version=version+1, updated_at=? WHERE id=? AND owner_id=? AND version=?', c.body.name, c.now, c.params.id, c.owner, c.body.version))) throw conflict(); return board(c, c.params.id); },
  'DELETE /boards/:id': async (c) => { if (!(await run(c.db, 'DELETE FROM boards WHERE id=? AND owner_id=?', c.params.id, c.owner))) throw notFound(); return null; },
  'PUT /boards/:id/pins': async (c) => {
    const b = await board(c, c.params.id), pins = c.body.pins; if (b.version !== c.body.version) throw conflict();
    if (new Set(pins.map((p) => `${p.resourceType}:${p.resourceId}`)).size !== pins.length) throw new HttpError(400, 'bad_request', 'A card can be saved to a board once.');
    for (const [k, t] of Object.entries(TABLE)) { const ids = pins.filter((p) => p.resourceType === k).map((p) => p.resourceId); for (let i = 0; i < ids.length; i += 50) { const s = ids.slice(i, i + 50); if ((await one<{ n: number }>(c.db, `SELECT COUNT(*) AS n FROM ${t} WHERE owner_id=? AND id IN (${qs(s.length)})`, c.owner, ...s))!.n !== s.length) throw notFound(); } }
    try { await c.db.batch([c.db.prepare('UPDATE boards SET version=CASE WHEN version=? THEN version+1 ELSE NULL END, updated_at=? WHERE id=?').bind(b.version, c.now, b.id), c.db.prepare('DELETE FROM pins WHERE board_id=? AND owner_id=?').bind(b.id, c.owner), ...pins.map((p, i) => c.db.prepare('INSERT INTO pins (board_id,owner_id,resource_type,resource_id,sort_order) VALUES (?,?,?,?,?)').bind(b.id, c.owner, p.resourceType, p.resourceId, i))]); } catch (e) { if (/constraint failed/i.test(String(e))) throw conflict(); throw e; }
    return board(c, b.id);
  },
  'GET /integrations': (c) => integrations(c),
  'POST /integrations/github/start': async (c) => {
    const kind: AppKind = c.body.access === 'retry' ? 'github_retry' : c.body.access === 'fix' ? 'github_fix' : 'github', a = requireApp(c, kind), state = random(32);
    await run(c.db, 'INSERT INTO auth_flows (id,kind,secret_hash,owner_id,return_to,expires_at,created_at) VALUES (?,?,?,?,?,?,?)', newId(), kind === 'github_fix' ? 'github' : kind, await sha256(state), c.owner, kind === 'github_fix' ? 'fix' : null, c.now + 10 * MINUTE, c.now);
    return { url: `${c.deps.githubWeb}/apps/${a.slug}/installations/new?state=${state}` };
  },
  'GET /integrations/github/callback': async (c) => {
    const q = c.url.searchParams, inst = q.get('installation_id') ?? '', done = (r: string) => redirect(`${c.env.APP_ORIGIN.split(',')[0]}/app/integrations#result=${r}`);
    const f = await c.db.prepare("UPDATE auth_flows SET consumed_at=? WHERE secret_hash=? AND kind IN ('github','github_retry') AND consumed_at IS NULL AND expires_at>? RETURNING owner_id, CASE return_to WHEN 'fix' THEN 'github_fix' ELSE kind END AS kind").bind(c.now, await sha256(q.get('state') ?? ''), c.now).first<{ owner_id: string; kind: AppKind }>();
    if (!f || !/^\d{1,20}$/.test(inst)) return done('expired');
    const a = requireApp(c, f.kind), tok = await exchangeCode(c, a.clientId, a.clientSecret, q.get('code') ?? ''); if (!tok) return done('provider');
    try {
      // The person who installed must be the workspace owner and must see this installation.
      const [who, seen, u] = await Promise.all([gh<{ id: number }>(c, '/user', tok), gh<{ installations: { id: number; account: { login: string }; permissions: Record<string, string> }[] }>(c, '/user/installations?per_page=100', tok), one<{ github_id: string }>(c.db, 'SELECT github_id FROM users WHERE id=? AND deleted_at IS NULL', f.owner_id)]);
      const i = seen.data.installations.find((x) => String(x.id) === inst); if (!u || String(who.data.id) !== u.github_id || !i) return done('not_allowed');
      const id = newId(), mayUse = async () => { const visible = new Set((await gh<{ repositories: GhRepo[] }>(c, `/user/installations/${inst}/repositories?per_page=100`, tok)).data.repositories.map((r) => r.id)); return (await listRepos(c, f.kind, inst)).filter((r) => visible.has(r.id)).slice(0, 20); };
      if (f.kind === 'github_fix') { const repos = (await mayUse()).map((r) => ({ repoId: String(r.id), fullName: r.full_name, private: r.private })); await c.db.batch([c.db.prepare('UPDATE fix_apps SET revoked_at=? WHERE owner_id=? AND revoked_at IS NULL').bind(c.now, f.owner_id), c.db.prepare('INSERT INTO fix_apps (id,owner_id,external_id,account,permissions,repositories,created_at) VALUES (?,?,?,?,?,?,?)').bind(id, f.owner_id, inst, i.account.login, JSON.stringify(i.permissions ?? PERMISSIONS.github_fix), JSON.stringify(repos), c.now), audit(c.db, f.owner_id, f.owner_id, 'integration.connect', id, 'ok', c.now)]); return done('connected'); }
      await c.db.batch([c.db.prepare('UPDATE integrations SET revoked_at=? WHERE owner_id=? AND provider=? AND revoked_at IS NULL').bind(c.now, f.owner_id, f.kind), c.db.prepare('INSERT INTO integrations (id,owner_id,provider,external_id,account,permissions,created_at) VALUES (?,?,?,?,?,?,?)').bind(id, f.owner_id, f.kind, inst, i.account.login, JSON.stringify(i.permissions ?? PERMISSIONS[f.kind]), c.now), audit(c.db, f.owner_id, f.owner_id, 'integration.connect', id, 'ok', c.now)]);
      const repos = await mayUse();
      if (repos.length) await c.db.batch(repos.map((r) => c.db.prepare('INSERT INTO repositories (id,owner_id,integration_id,repo_id,full_name,private,created_at) VALUES (?,?,?,?,?,?,?)').bind(newId(), f.owner_id, id, String(r.id), r.full_name, r.private ? 1 : 0, c.now)));
      return done('connected');
    } catch (e) { if (isUnique(e)) return done('in_use'); if (e instanceof ProviderError) return done('provider'); throw e; }
  },
  'PUT /integrations/:id/repositories': async (c) => {
    const i = await one<{ id: string; provider: AppKind; external_id: string }>(c.db, 'SELECT * FROM integrations WHERE id=? AND owner_id=? AND revoked_at IS NULL', c.params.id, c.owner); if (!i) throw notFound();
    let live: Map<string, GhRepo>; try { live = new Map((await listRepos(c, i.provider, i.external_id)).map((r) => [String(r.id), r])); } catch (e) { if (e instanceof ProviderError) throw new HttpError(503, 'dependency_unavailable', 'GitHub could not confirm repository access. Try again shortly.'); throw e; }
    // Only repositories already confirmed for this person can be mapped.
    const known = new Set((await all<{ repo_id: string }>(c.db, 'SELECT repo_id FROM repositories WHERE integration_id=?', i.id)).map((r) => r.repo_id)), want = c.body.repositories;
    for (const w of want) { if (!live.has(w.repoId) || !known.has(w.repoId)) throw notFound(); if (w.monitorId) await monitorRow(c, c.owner, w.monitorId); }
    await c.db.batch([c.db.prepare('UPDATE repositories SET monitor_id=NULL WHERE integration_id=?').bind(i.id), ...want.map((w) => c.db.prepare('UPDATE repositories SET monitor_id=?, full_name=?, private=? WHERE integration_id=? AND repo_id=?').bind(w.monitorId, live.get(w.repoId)!.full_name, live.get(w.repoId)!.private ? 1 : 0, i.id, w.repoId))]);
    return (await integrations(c, i.id))[0]!;
  },
  'DELETE /integrations/:id': async (c) => { if (await run(c.db, 'UPDATE fix_apps SET revoked_at=? WHERE id=? AND owner_id=? AND revoked_at IS NULL', c.now, c.params.id, c.owner)) { await audit(c.db, c.owner, c.owner, 'integration.revoke', c.params.id, 'ok', c.now).run(); return null; } if (!(await run(c.db, 'UPDATE integrations SET revoked_at=? WHERE id=? AND owner_id=? AND revoked_at IS NULL', c.now, c.params.id, c.owner))) throw notFound(); await c.db.batch([c.db.prepare("UPDATE actions SET state='cancelled', version=version+1 WHERE integration_id=? AND state='proposed'").bind(c.params.id), audit(c.db, c.owner, c.owner, 'integration.revoke', c.params.id, 'ok', c.now)]); return null; },
  'POST /hooks/github': async (c) => {
    const secret = c.env.GITHUB_WEBHOOK_SECRET; if (!secret) throw new HttpError(503, 'not_configured', 'Webhooks are not configured.');
    const { bytes, truncated } = await readCapped(c.req, 1024 * 1024); if (truncated) throw new HttpError(413, 'too_large', 'Payload is larger than 1 MiB.');
    if (!(await safeEqual(`sha256=${await hmacHex(secret, bytes.slice().buffer as ArrayBuffer)}`, c.req.headers.get('x-hub-signature-256') ?? ''))) throw new HttpError(401, 'unauthorized', 'Invalid signature.');
    const delivery = c.req.headers.get('x-github-delivery') ?? '', event = c.req.headers.get('x-github-event') ?? ''; if (!/^[\w-]{8,80}$/.test(delivery)) throw new HttpError(400, 'bad_request', 'Missing delivery ID.');
    let p: Hook; try { p = JSON.parse(new TextDecoder().decode(bytes)) as Hook; } catch { throw new HttpError(400, 'bad_request', 'Invalid JSON.'); }
    // The receipt commits with its effects, so a failed delivery can be sent again.
    const st = [c.db.prepare("INSERT INTO deliveries (provider,external_delivery_id,received_at) VALUES ('github',?,?)").bind(delivery, c.now), ...(await hook(c, event, p))];
    try { await c.db.batch(st); } catch (e) { if (!/deliveries/.test(String(e)) || !isUnique(e)) throw e; }
    return accepted();
  },
  'GET /channels': (c) => channels(c),
  'POST /channels': async (c) => {
    if ((await one<{ n: number }>(c.db, "SELECT COUNT(*) AS n FROM channels WHERE owner_id=? AND state<>'revoked'", c.owner))!.n >= 4) throw new HttpError(429, 'quota_exceeded', 'The limit is four alert channels.');
    const id = newId(), b = c.body;
    if (b.provider === 'discord') {
      if (!DISCORD_WEBHOOK.test(b.webhookUrl)) throw new HttpError(422, 'bad_request', 'Paste the full https://discord.com/api/webhooks/… address.', { fieldErrors: { webhookUrl: 'Not a canonical Discord webhook address.' } });
      await run(c.db, "INSERT INTO channels (id,owner_id,provider,label,encrypted_destination,state,created_at,updated_at) VALUES (?,?,'discord','Discord webhook',?,'active',?,?)", id, c.owner, await seal(c.env.DATA_ENCRYPTION_KEY, b.webhookUrl, `channel:${id}`), c.now, c.now); return { channel: await channel(c, id), pairing: null };
    }
    if (!c.env.TELEGRAM_BOT_TOKEN || !c.env.TELEGRAM_WEBHOOK_SECRET) throw new HttpError(503, 'not_configured', 'The operator has not configured Telegram.');
    const code = random(9), exp = c.now + 10 * MINUTE; await run(c.db, "INSERT INTO channels (id,owner_id,provider,label,pairing_hash,pairing_expires_at,state,created_at,updated_at) VALUES (?,?,'telegram','Telegram chat',?,?,'pairing',?,?)", id, c.owner, await sha256(code), exp, c.now, c.now);
    return { channel: await channel(c, id), pairing: { code, command: `/start ${code}`, expiresAt: iso(exp) } };
  },
  'POST /channels/:id/test': async (c) => {
    const ch = await channel(c, c.params.id); if (ch.state !== 'active' && ch.state !== 'disabled') throw conflict('Finish pairing before sending a test.'); await consume(c, 'channel_test', c.owner, HOUR, 5, 'Five test alerts per hour are allowed.');
    const id = newId(); await run(c.db, "INSERT INTO outbox (id,owner_id,event_id,channel_id,event_type,next_at,state,created_at,updated_at) VALUES (?,?,?,?,'test',?,'pending',?,?)", id, c.owner, `test-${id}`, ch.id, c.now, c.now, c.now); await dispatch(c, 3);
    return outDto((await one<OutRow>(c.db, 'SELECT * FROM outbox WHERE id=?', id))!);
  },
  'PATCH /channels/:id': async (c) => { const ch = await channel(c, c.params.id); if (ch.state !== 'active' && ch.state !== 'disabled') throw conflict('Finish pairing first.'); await c.db.batch([c.db.prepare('UPDATE channels SET state=?, updated_at=? WHERE id=?').bind(c.body.enabled ? 'active' : 'disabled', c.now, ch.id), ...(c.body.enabled ? [] : [c.db.prepare("UPDATE outbox SET state='cancelled', updated_at=? WHERE channel_id=? AND state='pending'").bind(c.now, ch.id)])]); return channel(c, ch.id); },
  'DELETE /channels/:id': async (c) => { const ch = await channel(c, c.params.id); await c.db.batch([c.db.prepare("UPDATE channels SET state='revoked', encrypted_destination=NULL, pairing_hash=NULL, updated_at=? WHERE id=?").bind(c.now, ch.id), c.db.prepare("UPDATE outbox SET state='cancelled', updated_at=? WHERE channel_id=? AND state IN ('pending','sending')").bind(c.now, ch.id), audit(c.db, c.owner, c.owner, 'channel.revoke', ch.id, 'ok', c.now)]); return null; },
  'GET /channels/:id/deliveries': async (c) => { const ch = await channel(c, c.params.id), [t, id] = readCursor(c.query.cursor), p = paginate(await all<OutRow & { created_at: number }>(c.db, 'SELECT * FROM outbox WHERE channel_id=? AND (created_at<? OR (created_at=? AND id<?)) ORDER BY created_at DESC, id DESC LIMIT ?', ch.id, t, t, id, c.query.limit + 1), c.query.limit, (o) => [o.created_at, o.id]); return paged(p.items.map(outDto), p.next); },
  'POST /hooks/telegram': async (c) => {
    if (!c.env.TELEGRAM_WEBHOOK_SECRET || !(await safeEqual(c.env.TELEGRAM_WEBHOOK_SECRET, c.req.headers.get('x-telegram-bot-api-secret-token') ?? ''))) throw new HttpError(401, 'unauthorized', 'Invalid secret.');
    const { bytes, truncated } = await readCapped(c.req, 64 * 1024); if (truncated) throw new HttpError(413, 'too_large', 'Payload is too large.');
    let u: { update_id?: number; message?: { text?: string; chat?: { id?: number; type?: string } } }; try { u = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new HttpError(400, 'bad_request', 'Invalid JSON.'); }
    if (!Number.isSafeInteger(u?.update_id)) throw new HttpError(400, 'bad_request', 'Invalid update.');
    if (!(await run(c.db, "INSERT OR IGNORE INTO deliveries (provider,external_delivery_id,received_at) VALUES ('telegram',?,?)", String(u.update_id), c.now))) return accepted();
    const chat = u.message?.chat?.id, text = u.message?.text ?? ''; if (!Number.isSafeInteger(chat)) return accepted();
    const dest = String(chat), hash = await sha256(`tg:${dest}`), start = /^\/start(?:@\w+)? ([A-Za-z0-9_-]{12})$/.exec(text)?.[1]; let reply = '';
    if (start) {
      const ch = await one<{ id: string }>(c.db, "SELECT id FROM channels WHERE pairing_hash=? AND state='pairing' AND pairing_expires_at>?", await sha256(start), c.now);
      if (ch) { await run(c.db, "UPDATE channels SET state='awaiting_confirmation', encrypted_destination=?, destination_hash=?, pairing_hash=NULL, updated_at=? WHERE id=? AND state='pairing'", await seal(c.env.DATA_ENCRYPTION_KEY, dest, `channel:${ch.id}`), hash, c.now, ch.id); reply = 'Reply /confirm to receive OpsPilot alerts in this chat. Ignore this message to decline.'; } else reply = 'This pairing code has expired. Create a new one in OpsPilot.';
    } else if (/^\/confirm(?:@\w+)?$/.test(text)) reply = (await run(c.db, "UPDATE channels SET state='active', pairing_expires_at=NULL, updated_at=? WHERE destination_hash=? AND state='awaiting_confirmation' AND pairing_expires_at>?", c.now, hash, c.now)) ? 'Alerts are on for this chat. Send /stop at any time.' : 'There is nothing to confirm.';
    else if (/^\/stop(?:@\w+)?$/.test(text)) { await run(c.db, "UPDATE channels SET state='disabled', updated_at=? WHERE destination_hash=? AND state='active'", c.now, hash); reply = 'Alerts are off for this chat.'; }
    if (reply && c.env.TELEGRAM_BOT_TOKEN) try { const r = await c.deps.fetch(`${c.deps.telegramApi}/bot${c.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: reply }), signal: AbortSignal.timeout(8000) }); await r.body?.cancel(); } catch { /* The person can send the command again. */ }
    return accepted();
  },
  'GET /status-page': statusPage,
  'PUT /status-page': async (c) => {
    const b = c.body; if (isReservedSlug(b.slug)) throw new HttpError(400, 'bad_request', 'This address is reserved.', { fieldErrors: { slug: 'Choose a different address.' } });
    if (new Set(b.services.map((s) => s.monitorId)).size !== b.services.length) throw new HttpError(400, 'bad_request', 'Add each service once.'); for (const s of b.services) await monitorRow(c, c.owner, s.monitorId);
    const cur = await one<{ id: string }>(c.db, 'SELECT id FROM status_pages WHERE owner_id=?', c.owner), id = cur?.id ?? newId();
    try { await c.db.batch([c.db.prepare('INSERT INTO status_pages (id,owner_id,slug,title,created_at,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT (owner_id) DO UPDATE SET slug=excluded.slug, title=excluded.title, published=CASE WHEN ? THEN published ELSE 0 END, updated_at=excluded.updated_at').bind(id, c.owner, b.slug, b.title, c.now, c.now, b.services.length ? 1 : 0), c.db.prepare('DELETE FROM public_services WHERE page_id=?').bind(id), ...b.services.map((s, i) => c.db.prepare('INSERT INTO public_services (page_id,owner_id,monitor_id,alias,sort_order) VALUES (?,?,?,?,?)').bind(id, c.owner, s.monitorId, s.alias, i))]); }
    catch (e) { if (isUnique(e)) throw new HttpError(409, 'conflict', 'This address is taken.', { fieldErrors: { slug: 'Choose a different address.' } }); throw e; }
    return statusPage(c);
  },
  'POST /status-page/publish': (c) => setPublished(c, 1),
  'POST /status-page/unpublish': (c) => setPublished(c, 0),
  'POST /status-page/updates': async (c) => { const p = await one<{ id: string }>(c.db, 'SELECT id FROM status_pages WHERE owner_id=?', c.owner); if (!p) throw new HttpError(422, 'bad_request', 'Set up the status page first.'); const id = newId(); await run(c.db, 'INSERT INTO public_updates (id,owner_id,page_id,public_text,state,created_at) VALUES (?,?,?,?,?,?)', id, c.owner, p.id, c.body.text, c.body.state, c.now); return { id, text: c.body.text, state: c.body.state, at: iso(c.now) }; },
  'DELETE /status-page/updates/:id': async (c) => { if (!(await run(c.db, 'DELETE FROM public_updates WHERE id=? AND owner_id=?', c.params.id, c.owner))) throw notFound(); return null; },
  'GET /public/status/:slug': async (c) => {
    const pg = await one<{ id: string; title: string }>(c.db, 'SELECT p.id, p.title FROM status_pages p JOIN users u ON u.id=p.owner_id AND u.deleted_at IS NULL WHERE p.slug=? AND p.published=1', c.params.slug); if (!pg) throw notFound();
    const rows = await all<MonitorRow & { alias: string }>(c.db, 'SELECT m.*, s.alias FROM public_services s JOIN monitors m ON m.id=s.monitor_id WHERE s.page_id=? ORDER BY s.sort_order', pg.id), p = await cadence(c), today = floorDay(c.now), mids = rows.map((m) => m.id);
    const mt = mids.length ? await all<{ monitor_id: string; start: number; end: number; message: string }>(c.db, `SELECT monitor_id, start_at AS start, end_at AS "end", message FROM maintenance WHERE monitor_id IN (${qs(mids.length)}) AND end_at>? AND start_at<? ORDER BY start_at`, ...mids, c.now, c.now + 14 * DAY) : [];
    const services = await Promise.all(rows.map(async (m) => {
      const [r, t] = await Promise.all([rollups(c, m.id, today - 89 * DAY), dayStats(c, m, today, c.now - MINUTE, p)]), days = [...r.filter((x) => x.day < today).map((x) => ({ day: x.day, ok: x.ok, known: x.known, expected: x.expected })), { day: today, ok: t.ok, known: t.known, expected: t.expected }];
      const total = availability(days.reduce((a, d) => a + d.ok, 0), days.reduce((a, d) => a + d.known, 0), days.reduce((a, d) => a + d.expected, 0));
      return { name: m.alias, status: displayStatus({ status: m.status, lastCheckAt: m.last_check_at, paused: !!m.paused, inMaintenance: within(c.now, mt.filter((x) => x.monitor_id === m.id)), verifiedUntil: m.verified_until, now: c.now, staleMs: staleAfter(c.now, p) }).status, lastCheckAt: isoN(m.last_check_at), availability: total.availability, coverage: total.coverage, history: days.map((d) => { const a = availability(d.ok, d.known, d.expected); return { day: iso(d.day), availability: a.availability, coverage: a.coverage }; }) };
    }));
    const up = await all<{ public_text: string; state: string; created_at: number }>(c.db, 'SELECT public_text, state, created_at FROM public_updates WHERE page_id=? ORDER BY created_at DESC LIMIT 20', pg.id);
    return { title: pg.title, generatedAt: iso(c.now), services, maintenance: mt.map((x) => ({ service: rows.find((m) => m.id === x.monitor_id)!.alias, startsAt: iso(x.start), endsAt: iso(x.end), message: x.message })), updates: up.map((x) => ({ text: x.public_text, state: x.state, at: iso(x.created_at) })) };
  },
});

interface Hook {
  action?: string; installation?: { id: number }; repository?: { id: number; full_name: string; default_branch: string }; repositories_removed?: { id: number }[];
  ref?: string; after?: string; deleted?: boolean; head_commit?: { timestamp?: string } | null;
  workflow_run?: { id: number; run_attempt: number; name: string; path: string; head_branch: string | null; head_sha: string; status: string; conclusion: string | null; html_url: string; updated_at: string; run_started_at?: string };
  deployment?: { id: number; environment: string; sha: string; ref: string }; deployment_status?: { state: string; target_url?: string; environment_url?: string; created_at: string };
}
const SHA = /^[0-9a-f]{40}$/, https = (u: unknown) => (typeof u === 'string' && /^https:\/\/[^\s"'<>]{1,500}$/.test(u) ? u : null), when = (s: unknown, now: number) => { const t = typeof s === 'string' ? Date.parse(s) : NaN; return Number.isFinite(t) ? Math.min(t, now) : now; };
/** Builds effects for one verified delivery. Unknown installations and repositories produce none. */
async function hook(c: H, event: string, p: Hook): Promise<D1PreparedStatement[]> {
  const inst = String(p.installation?.id ?? ''); if (!/^\d+$/.test(inst)) return [];
  if (event === 'installation' && (p.action === 'deleted' || p.action === 'suspend')) return [c.db.prepare("UPDATE actions SET state='cancelled', version=version+1 WHERE state='proposed' AND integration_id IN (SELECT id FROM integrations WHERE external_id=?)").bind(inst), c.db.prepare('UPDATE integrations SET revoked_at=? WHERE external_id=? AND revoked_at IS NULL').bind(c.now, inst), c.db.prepare('UPDATE fix_apps SET revoked_at=? WHERE external_id=? AND revoked_at IS NULL').bind(c.now, inst)];
  if (event === 'installation_repositories') return (p.repositories_removed ?? []).slice(0, 100).map((r) => c.db.prepare('DELETE FROM repositories WHERE repo_id=? AND integration_id IN (SELECT id FROM integrations WHERE external_id=?)').bind(String(r.id), inst));
  const rid = String(p.repository?.id ?? ''), repos = await all<{ id: string; owner_id: string; monitor_id: string | null; provider: AppKind; full_name: string }>(c.db, 'SELECT r.id, r.owner_id, r.monitor_id, r.full_name, i.provider FROM repositories r JOIN integrations i ON i.id=r.integration_id WHERE i.external_id=? AND i.revoked_at IS NULL AND r.repo_id=?', inst, rid), out: D1PreparedStatement[] = [];
  for (const r of repos) {
    if (event === 'push' && r.provider === 'github' && !p.deleted && SHA.test(p.after ?? '') && p.ref === `refs/heads/${p.repository!.default_branch}`)
      out.push(c.db.prepare("INSERT INTO deployments (id,owner_id,repo_ref,monitor_id,provider_id,environment,branch,sha,state,observed_at) VALUES (?,?,?,?,?,'none',?,?,'pushed',?) ON CONFLICT (repo_ref,provider_id) DO NOTHING").bind(newId(), r.owner_id, r.id, r.monitor_id, `push:${p.after}`, p.repository!.default_branch, p.after!, when(p.head_commit?.timestamp, c.now)));
    if (event === 'workflow_run' && p.workflow_run && SHA.test(p.workflow_run.head_sha)) {
      const w = p.workflow_run, t = (s: unknown) => String(s ?? '').slice(0, 200);
      if (r.provider === 'github') out.push(c.db.prepare("INSERT INTO workflow_runs (id,owner_id,repo_ref,monitor_id,run_id,attempt,workflow,workflow_path,branch,sha,status,conclusion,url,observed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (repo_ref,run_id) DO UPDATE SET attempt=excluded.attempt, status=excluded.status, conclusion=excluded.conclusion, observed_at=excluded.observed_at WHERE excluded.attempt>attempt OR (excluded.attempt=attempt AND status<>'completed')").bind(newId(), r.owner_id, r.id, r.monitor_id, String(w.id), Number(w.run_attempt) || 1, t(w.name), t(w.path), t(w.head_branch), w.head_sha, t(w.status), w.conclusion ? t(w.conclusion) : null, https(w.html_url), when(w.updated_at, c.now)));
      if (r.provider === 'github') {
        const finished = w.status === 'completed', conclusion = finished && w.conclusion ? t(w.conclusion) : null, at = when(w.updated_at, c.now), start = Date.parse(w.run_started_at ?? ''), i = { provider: 'github' as const, source: r.full_name, repoRef: r.id, connectorId: null, externalId: String(w.id), attempt: Number(w.run_attempt) || 1, name: t(w.name), branch: t(w.head_branch) || null, sha: w.head_sha, status: finished ? ('completed' as const) : w.status === 'in_progress' ? ('running' as const) : ('queued' as const), conclusion, url: https(w.html_url), startedAt: Number.isFinite(start) ? start : null, finishedAt: finished ? at : null, at, logState: isFailed(conclusion) ? ('pending' as const) : ('none' as const) };
        out.push(upsertRun(c, r.owner_id, i)); if (finished) out.push(...(await settleReruns(c, r.owner_id, 'github', r.full_name, i.externalId, i.attempt, conclusion))); if (conclusion === 'success') out.push(markFixed(c, r.owner_id, i));
      }
      if (w.status === 'completed') for (const a of await all<ActionRow>(c.db, "SELECT * FROM actions WHERE owner_id=? AND repo_id=? AND run_id=? AND run_attempt<? AND state IN ('executing','accepted','unknown')", r.owner_id, rid, String(w.id), Number(w.run_attempt) || 1)) if (!out.some((x) => (x as { action?: string }).action === a.id)) out.push(...settle(c, a, w.conclusion).map((x) => Object.assign(x, { action: a.id })));
    }
    if (event === 'deployment_status' && r.provider === 'github' && p.deployment && p.deployment_status && SHA.test(p.deployment.sha)) {
      const d = p.deployment, s = p.deployment_status, at = when(s.created_at, c.now), state = /^(?:success|failure|error|inactive|in_progress|queued|pending)$/.test(s.state) ? s.state : 'unknown', env = String(d.environment).slice(0, 60);
      const old = await one<{ id: string }>(c.db, 'SELECT id FROM deployments WHERE repo_ref=? AND provider_id=?', r.id, String(d.id)), id = old?.id ?? newId();
      // "inactive" means a newer release replaced this one. The original outcome stays.
      out.push(c.db.prepare("INSERT INTO deployments (id,owner_id,repo_ref,monitor_id,provider_id,environment,branch,sha,state,url,observed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (repo_ref,provider_id) DO UPDATE SET state=excluded.state, url=excluded.url, observed_at=excluded.observed_at WHERE excluded.observed_at>=observed_at AND excluded.state<>'inactive'").bind(id, r.owner_id, r.id, r.monitor_id, String(d.id), env, String(d.ref).slice(0, 120), d.sha, state, https(s.environment_url) ?? https(s.target_url), at));
      const i = state === 'success' && r.monitor_id ? await one<IncidentRow>(c.db, "SELECT * FROM incidents WHERE monitor_id=? AND lifecycle<>'resolved' AND first_bad_at-1800000<=?", r.monitor_id, at) : null;
      if (i) out.push(insertEvidence(c, r.owner_id, i.id, { id: `deploy-${id}`, kind: 'deployment', text: `Commit ${d.sha.slice(0, 7)} was deployed to ${env} at ${hm(at)}.`, at, url: https(s.environment_url) }, i.snapshot_version + 1), insertEvent(c, r.owner_id, i.id, 'deployment', 'github', `Commit ${d.sha.slice(0, 7)} was deployed to ${env}.`, at), c.db.prepare('UPDATE incidents SET snapshot_version=snapshot_version+1, version=version+1 WHERE id=?').bind(i.id));
    }
  }
  return out;
}
