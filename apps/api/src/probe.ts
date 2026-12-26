import { PROOF_PATH, type Outcome } from '@opspilot/domain';
import type { Deps } from './env';
import { readCapped, safeEqual, sha256 } from './util';
export const PROBE_TIMEOUT = 8000, USER_AGENT = 'OpsPilot-HealthCheck/3.0 (+/help#probe)';
export interface ProbeResult { result: Outcome; code: number | null; latencyMs: number | null; reason: string; fingerprint: string; retryAfterMs: number }

async function get(deps: Deps, url: string) {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), PROBE_TIMEOUT), t = deps.now();
  const init: RequestInit = { method: 'GET', redirect: 'manual', cache: 'no-store', signal: ac.signal, headers: { 'user-agent': USER_AGENT, accept: '*/*' } };
  try { const res = await deps.fetch(url, init); return { res, ms: Math.max(0, deps.now() - t), done: () => clearTimeout(timer), timedOut: () => ac.signal.aborted }; }
  catch (e) { clearTimeout(timer); if (ac.signal.aborted) return { res: null, ms: PROBE_TIMEOUT }; throw e; }
}
/** One GET from this Worker. A failure describes this location only. */
export async function probe(deps: Deps, m: { url: string; expected: number; marker: string | null }): Promise<ProbeResult> {
  const out = (result: Outcome, code: number | null, latencyMs: number | null, reason: string, fingerprint: string, retryAfterMs = 0): ProbeResult => ({ result, code, latencyMs, reason, fingerprint, retryAfterMs });
  let r: Awaited<ReturnType<typeof get>>;
  try { r = await get(deps, m.url); } catch { return out('unknown', null, null, 'The probe could not complete the connection. The cause is unclassified.', 'transport'); }
  if (!r.res) return out('fail', null, null, 'No response headers within 8 seconds.', 'timeout');
  const { res, ms } = r, code = res.status;
  try {
    if (code === 429) {
      const h = res.headers.get('retry-after') ?? '', s = /^\d+$/.test(h) ? Number(h) * 1000 : Date.parse(h) - deps.now();
      await res.body?.cancel(); return out('throttled', code, ms, 'The service asked the probe to slow down (HTTP 429).', 'throttled', Math.min(3_600_000, Math.max(0, Number.isFinite(s) ? s : 300_000)));
    }
    if (code >= 300 && code < 400) { await res.body?.cancel(); return out('fail', code, ms, `HTTP ${code} redirect. Redirects are not followed.`, 'redirect'); }
    if (m.expected ? code !== m.expected : code < 200 || code > 299) { await res.body?.cancel(); return out('fail', code, ms, `HTTP ${code}.`, `http_${code}`); }
    if (!m.marker) { await res.body?.cancel(); return out('ok', code, ms, `HTTP ${code}.`, 'ok'); }
    const { bytes } = await readCapped(res, 16 * 1024);
    return new TextDecoder().decode(bytes).includes(m.marker) ? out('ok', code, ms, `HTTP ${code} with the expected text.`, 'ok') : out('fail', code, ms, `HTTP ${code}, but the expected text was not in the first 16 KiB.`, 'marker_missing');
  } catch { return r.timedOut!() ? out('fail', code, ms, 'The response body did not arrive within 8 seconds.', 'timeout') : out('unknown', code, ms, 'The response body could not be read.', 'transport'); }
  finally { r.done!(); }
}
/** Fetches only the fixed proof path on an already validated host. */
export async function checkProof(deps: Deps, host: string, tokenHash: string): Promise<{ ok: boolean; message: string }> {
  let r: Awaited<ReturnType<typeof get>>;
  try { r = await get(deps, `https://${host}${PROOF_PATH}`); } catch { return { ok: false, message: 'The proof file could not be reached.' }; }
  if (!r.res) return { ok: false, message: 'The proof file did not answer within 8 seconds.' };
  try {
    if (r.res.status !== 200) { await r.res.body?.cancel(); return { ok: false, message: `The proof file returned HTTP ${r.res.status}. It must return 200 without a redirect.` }; }
    const { bytes, truncated } = await readCapped(r.res, 256);
    if (truncated) return { ok: false, message: 'The proof file is too long. It must contain only the token.' };
    return (await safeEqual(await sha256(new TextDecoder().decode(bytes).trim()), tokenHash)) ? { ok: true, message: 'Verified.' } : { ok: false, message: 'The proof file does not match this challenge.' };
  } catch { return { ok: false, message: 'The proof file could not be read.' }; } finally { r.done!(); }
}
