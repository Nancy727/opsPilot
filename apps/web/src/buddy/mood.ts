import { useSyncExternalStore } from 'react';
/** What Buddy is doing. A cue plays once and settles; `think` lasts until something replaces it. */
export type Mood = 'idle' | 'wave' | 'nod' | 'think' | 'cheer' | 'worry' | 'point';
const LASTS: Record<Mood, number> = { idle: 0, wave: 2200, nod: 800, think: 0, cheer: 1700, worry: 2000, point: 0 };
const RANK: Record<Mood, number> = { idle: 0, nod: 1, think: 2, wave: 3, worry: 3, cheer: 4, point: 3 };
let mood: Mood = 'idle', timer = 0; const subs = new Set<() => void>(), set = (m: Mood) => { mood = m; subs.forEach((f) => f()); };
/** Direction from Buddy to what he is showing, in screen pixels. Used while he flies and points. */
export const aim = { x: 0, y: 0 };
export const getMood = () => mood;
export function cue(m: Mood) {
  if (m !== 'idle' && timer && RANK[m] < RANK[mood]) return; clearTimeout(timer); timer = 0; set(m);
  if (LASTS[m]) timer = window.setTimeout(() => { timer = 0; set('idle'); }, LASTS[m]);
}
export const useMood = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, getMood);
/** Finished pieces of work earn a bounce. Everything else that succeeds gets a nod. */
const WINS = new Set(['POST /monitors/:id/verify', 'POST /incidents/:id/save-fix', 'POST /status-page/publish', 'POST /documents', 'POST /maintenance', 'POST /boards', 'POST /fixes/:id/approve', 'POST /connectors']);
export const moodFor = (key: string | undefined, ok: boolean): Mood | null => (!key || key.startsWith('DELETE') || key === 'POST /logout' ? null : ok ? (WINS.has(key) ? 'cheer' : 'nod') : 'worry');
