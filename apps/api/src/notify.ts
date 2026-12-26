import { nextRetry } from '@opspilot/domain';
import type { Ctx } from './env';
import { all, hm, newId, one, run, unseal } from './util';
interface Job { id: string; owner_id: string; event_id: string; channel_id: string; event_type: string; incident_id: string | null; attempt: number }
interface Chan { id: string; provider: 'telegram' | 'discord'; state: string; encrypted_destination: string | null }
export async function sendTo(c: Ctx, ch: Chan, text: string): Promise<{ ok: boolean; terminal: boolean; retryAfterMs: number; error: string | null }> {
  if (!ch.encrypted_destination) return { ok: false, terminal: true, retryAfterMs: 0, error: 'No destination is stored.' };
  const dest = await unseal(c.env.DATA_ENCRYPTION_KEY, ch.encrypted_destination, `channel:${ch.id}`);
  if (ch.provider === 'telegram' && !c.env.TELEGRAM_BOT_TOKEN) return { ok: false, terminal: true, retryAfterMs: 0, error: 'Telegram is not configured by the operator.' };
  const [url, body] = ch.provider === 'telegram' ? [`${c.deps.telegramApi}/bot${c.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { chat_id: dest, text, link_preview_options: { is_disabled: true } }] : [dest, { content: text, allowed_mentions: { parse: [] } }];
  try {
    const res = await c.deps.fetch(url, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    const ra = Number(res.headers.get('retry-after')) * 1000 || 0; await res.body?.cancel();
    if (res.status >= 200 && res.status < 300) return { ok: true, terminal: false, retryAfterMs: 0, error: null };
    // Only the status is kept. URLs and bodies can hold credentials.
    return { ok: false, terminal: [400, 401, 403, 404, 410].includes(res.status), retryAfterMs: ra, error: `The provider returned HTTP ${res.status}.` };
  } catch { return { ok: false, terminal: false, retryAfterMs: 0, error: 'The provider did not answer. This alert may arrive twice.' }; }
}
const WORDS: Record<string, string> = { opened: 'Incident opened', escalated: 'Incident escalated', resolved: 'Recovery confirmed', still_affected: 'Still affected after maintenance', test: 'Test alert', pipeline_failed: 'Pipeline failed' };
async function message(c: Ctx, j: Job): Promise<string | null> {
  if (j.event_type === 'pipeline_failed') {
    const p = await one<{ id: string; name: string; branch: string | null; stage: string | null; label: string; at: number }>(c.db, 'SELECT p.id, p.name, p.branch, a.stage, u.alert_label AS label, COALESCE(p.finished_at,p.observed_at) AS at FROM pipeline_runs p JOIN users u ON u.id=p.owner_id LEFT JOIN analyses a ON a.run_id=p.id AND a.attempt=p.attempt WHERE p.id=? AND p.owner_id=?', j.event_id.slice('pipeline:'.length), j.owner_id); if (!p) return null;
    return `${WORDS.pipeline_failed}: ${p.label === 'alias' ? 'a connected pipeline' : `${p.name}${p.branch ? ` on ${p.branch}` : ''}${p.stage ? `, in ${p.stage}` : ''}`}\nObserved: ${hm(p.at)}\n${c.env.APP_ORIGIN.split(',')[0]}/app/pipelines/${p.id}`;
  }
  if (!j.incident_id) return `OpsPilot: ${WORDS[j.event_type] ?? 'Update'}. Alerts from your workspace will arrive here.`;
  const r = await one<{ name: string; alias: string | null; label: string; severity: string; at: number }>(c.db, 'SELECT m.name, p.alias, u.alert_label AS label, i.severity, e.at FROM incidents i JOIN monitors m ON m.id=i.monitor_id JOIN users u ON u.id=i.owner_id JOIN events e ON e.id=? LEFT JOIN public_services p ON p.monitor_id=m.id WHERE i.id=? AND i.owner_id=?', j.event_id, j.incident_id, j.owner_id);
  if (!r) return null;
  const label = r.label === 'alias' ? (r.alias ?? 'A monitored service') : r.name;
  return `${WORDS[j.event_type] ?? 'Update'}: ${label}\nSeverity: ${r.severity}\nObserved: ${hm(r.at)}\n${c.env.APP_ORIGIN.split(',')[0]}/app/incidents/${j.incident_id}`;
}
/** Bounded dispatcher. A lease stops two cron runs from sending the same row. */
export async function dispatch(c: Ctx, limit = 6): Promise<number> {
  const due = await all<Job>(c.db, "SELECT * FROM outbox WHERE (state='pending' AND next_at<=?) OR (state='sending' AND lease_until<?) ORDER BY next_at LIMIT ?", c.now, c.now, limit);
  let sent = 0;
  for (const j of due) {
    const lease = newId();
    if (!(await run(c.db, "UPDATE outbox SET state='sending', lease_token=?, lease_until=?, attempt=attempt+1, updated_at=? WHERE id=? AND attempt=? AND (state='pending' OR (state='sending' AND lease_until<?))", lease, c.now + 60_000, c.now, j.id, j.attempt, c.now))) continue;
    const done = (state: string, next: number | null, err: string | null) => run(c.db, 'UPDATE outbox SET state=?, next_at=?, last_error=?, lease_token=NULL, updated_at=? WHERE id=? AND lease_token=?', state, next, err, c.now, j.id, lease);
    const ch = await one<Chan>(c.db, 'SELECT id, provider, state, encrypted_destination FROM channels WHERE id=? AND owner_id=?', j.channel_id, j.owner_id);
    if (!ch || (ch.state !== 'active' && j.event_type !== 'test') || ch.state === 'revoked') { await done('cancelled', null, null); continue; }
    const text = await message(c, j); if (!text) { await done('cancelled', null, null); continue; }
    let r: Awaited<ReturnType<typeof sendTo>>;
    try { r = await sendTo(c, ch, text); } catch { r = { ok: false, terminal: true, retryAfterMs: 0, error: 'The stored destination could not be read.' }; }
    if (r.ok) { await done('sent', null, null); sent++; continue; }
    const next = r.terminal ? null : nextRetry(j.attempt + 1, c.now, r.retryAfterMs);
    await done(next === null ? 'failed' : 'pending', next, r.error);
  }
  return sent;
}
