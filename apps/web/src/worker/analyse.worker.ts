import { analyse } from '@opspilot/domain/analyse';
import { analyseConfig, type ConfigKind } from '@opspilot/domain/config';
export type Job = { kind: 'log'; text: string } | { kind: 'config'; type: ConfigKind; text: string; siblings: Partial<Record<ConfigKind, string>> };
// Everything stays in this thread. The worker makes no network requests.
self.onmessage = (e: MessageEvent<Job>) => { try { const j = e.data; self.postMessage({ ok: true, result: j.kind === 'log' ? analyse(j.text) : analyseConfig(j.type, j.text, j.siblings) }); } catch { self.postMessage({ ok: false }); } };
