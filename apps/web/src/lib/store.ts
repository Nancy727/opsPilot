import { useSyncExternalStore } from 'react';
/** Session token: this tab only. Preferences: this browser only. Private API data is never persisted. */
export interface Prefs { theme: 'system' | 'light' | 'dark'; density: 'comfortable' | 'compact'; utc: boolean; buddy: 'on' | 'quiet' | 'small'; voice: boolean; view: 'board' | 'list' }
const D: Prefs = { theme: 'system', density: 'comfortable', utc: false, buddy: 'on', voice: true, view: 'board' };
function store<T>(init: T) { let v = init; const s = new Set<() => void>(); return { get: () => v, set: (n: T) => { v = n; s.forEach((f) => f()); }, sub: (f: () => void) => { s.add(f); return () => { s.delete(f); }; } }; }
const read = (k: Storage | null, key: string) => { try { return k?.getItem(key) ?? null; } catch { return null; } };
const ss = () => { try { return window.sessionStorage; } catch { return null; } }, ls = () => { try { return window.localStorage; } catch { return null; } };
const prefs = store<Prefs>((() => { try { return { ...D, ...(JSON.parse(read(ls(), 'opspilot-ui') ?? '{}') as Partial<Prefs>) }; } catch { return D; } })());
const token = store<string | null>(read(ss(), 'opspilot-session'));
const online = store(navigator.onLine);
addEventListener('online', () => online.set(true)); addEventListener('offline', () => online.set(false));
export function applyPrefs(p = prefs.get()) { const r = document.documentElement; if (p.theme === 'system') delete r.dataset.theme; else r.dataset.theme = p.theme; r.dataset.density = p.density; }
export const usePrefs = () => useSyncExternalStore(prefs.sub, prefs.get);
export const setPrefs = (p: Partial<Prefs>) => { const n = { ...prefs.get(), ...p }; prefs.set(n); applyPrefs(n); try { ls()?.setItem('opspilot-ui', JSON.stringify(n)); } catch { /* optional */ } };
export const useToken = () => useSyncExternalStore(token.sub, token.get);
export const getToken = token.get;
export const setToken = (t: string | null) => { token.set(t); try { if (t) ss()?.setItem('opspilot-session', t); else ss()?.removeItem('opspilot-session'); } catch { /* memory only */ } };
export const useOnline = () => useSyncExternalStore(online.sub, online.get);
export const temp = { get: (k: string) => read(ss(), k), set: (k: string, v: string) => { try { ss()?.setItem(k, v); } catch { /* handled by caller */ } }, del: (k: string) => { try { ss()?.removeItem(k); } catch { /* optional */ } } };
const mq = new Map<string, MediaQueryList>(), media = (q: string) => { let m = mq.get(q); if (!m) mq.set(q, (m = matchMedia(q))); return m; };
export const useMedia = (q: string) => useSyncExternalStore((f) => { const m = media(q); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, () => media(q).matches);
/** Only the device's own accessibility setting stills the scenes. The app has no pause control. */
export const useReducedMotion = () => useMedia('(prefers-reduced-motion: reduce)');
const say = store(''); export const announce = (m: string) => { say.set(''); setTimeout(() => say.set(m), 50); }; export const useAnnouncement = () => useSyncExternalStore(say.sub, say.get);
let clock = Date.now(); const clockSubs = new Set<() => void>(); setInterval(() => { clock = Date.now(); clockSubs.forEach((f) => f()); }, 15_000);
export const useNow = () => useSyncExternalStore((f) => { clockSubs.add(f); return () => { clockSubs.delete(f); }; }, () => clock);
