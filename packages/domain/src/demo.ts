/** Fictional replay data. It runs through the same reducer as live monitoring. */
import { initialState, reduce, type MonitorState } from './reducer';
const T = (hm: string) => Date.parse(`2026-01-15T${hm}:00Z`);
export interface DemoFrame { at: number; label: string; detail: string; kind: 'check' | 'deployment' | 'note' | 'opened' | 'recovering' | 'resolved'; state: MonitorState; code: number | null; opened: boolean; resolved: boolean }
const STEPS: { hm: string; code?: number; kind: DemoFrame['kind']; label: string; detail: string }[] = [
  { hm: '09:55', code: 200, kind: 'check', label: 'Healthy check', detail: 'Payments worker answered HTTP 200 in 212 ms.' },
  { hm: '09:57', kind: 'deployment', label: 'Deployment succeeded', detail: 'Commit 4c1f9ae was deployed to production.' },
  { hm: '10:00', code: 500, kind: 'check', label: 'First failed check', detail: 'HTTP 500. One failure is recorded as suspect.' },
  { hm: '10:05', code: 500, kind: 'opened', label: 'Incident opened', detail: 'Second consecutive HTTP 500. One alert is queued.' },
  { hm: '10:06', kind: 'note', label: 'Approved log excerpt', detail: 'Error: Missing required environment variable QUEUE_URL' },
  { hm: '10:08', kind: 'note', label: 'Manual correction recorded', detail: 'Owner restored the missing configuration outside OpsPilot.' },
  { hm: '10:10', code: 200, kind: 'recovering', label: 'First healthy check', detail: 'HTTP 200. The incident stays open until a second healthy check.' },
  { hm: '10:15', code: 200, kind: 'resolved', label: 'Recovery confirmed', detail: 'Second consecutive HTTP 200. Estimated duration 10 minutes.' },
];
export function demoFrames(): DemoFrame[] {
  let state = initialState(), opened = false, resolved = false;
  return STEPS.map((s) => {
    const at = T(s.hm);
    if (s.code) {
      const r = reduce(state, { slot: at, outcome: s.code === 200 ? 'ok' : 'fail', anomalous: false, gap: false, reason: `HTTP ${s.code}` });
      state = r.state; opened ||= r.events.some((e) => e.type === 'opened'); resolved ||= r.events.some((e) => e.type === 'resolved');
    }
    return { at, label: s.label, detail: s.detail, kind: s.kind, state, code: s.code ?? null, opened, resolved };
  });
}
export const DEMO_TIMES = { firstBad: T('10:00'), detected: T('10:05'), recovered: T('10:10'), confirmed: T('10:15') };
