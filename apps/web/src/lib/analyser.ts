import type { Analysis } from '@opspilot/domain/analyse';
import type { Job } from '../worker/analyse.worker';
/** Runs one job in a dedicated worker. Aborting terminates the thread. */
export function runAnalysis(job: Job, signal: AbortSignal): Promise<Analysis> {
  return new Promise((yes, no) => {
    const w = new Worker(new URL('../worker/analyse.worker.ts', import.meta.url), { type: 'module' }), end = () => { clearTimeout(t); w.terminate(); }, t = setTimeout(() => { end(); no(new Error('This input took too long to read. Try a smaller part.')); }, 15_000);
    signal.addEventListener('abort', () => { end(); no(new DOMException('Cancelled', 'AbortError')); }, { once: true });
    w.onmessage = (e: MessageEvent<{ ok: boolean; result: Analysis }>) => { end(); if (e.data.ok) yes(e.data.result); else no(new Error('This input could not be read.')); }; w.onerror = () => { end(); no(new Error('The local analyser could not start in this browser.')); }; w.postMessage(job);
  });
}
