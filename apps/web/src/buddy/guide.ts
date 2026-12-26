import { useSyncExternalStore } from 'react';
import { isTalking } from './voice';
/** Finds a control, brings it into view and rings it. The page's own elements are never restyled. */
let ring: HTMLElement | null = null, timer = 0; const subs = new Set<() => void>(), set = (e: HTMLElement | null) => { ring = e; subs.forEach((f) => f()); };
export const useRing = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => ring);
export const clearRing = () => { clearTimeout(timer); set(null); };
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const shown = (e: HTMLElement | null) => (e && e.getClientRects().length ? e : null);
export const frame = () => new Promise<void>((r) => { let done = false; const f = () => { if (!done) { done = true; r(); } }; requestAnimationFrame(f); setTimeout(f, 60); });
export async function waitFor(id: string, ms = 5000, alive = () => true) {
  const end = performance.now() + ms; for (;;) { const e = shown(document.getElementById(id)); if (e) return e; if (performance.now() > end || !alive()) return null; await new Promise((r) => setTimeout(r, 80)); }
}
function bring(e: HTMLElement) { const tall = e.getBoundingClientRect().height > innerHeight * 0.6; if (!e.closest('header.app-bar')) e.scrollIntoView({ block: tall ? 'start' : 'center', behavior: calm() ? 'auto' : 'smooth' }); }
export function spotlight(e: HTMLElement) {
  clearTimeout(timer); bring(e); set(e);
  // Data that arrives late can push the target away, so look once more.
  setTimeout(() => { if (ring !== e || !e.isConnected) return; const r = e.getBoundingClientRect(); if (r.top > innerHeight - 80 || r.bottom < 90) bring(e); }, 900);
  // The ring stays while Buddy is still talking about it, up to a limit.
  const start = performance.now(), check = () => { if (ring !== e) return; const t = performance.now() - start; if (t > 14_000 || (t > 4800 && !isTalking())) set(null); else timer = window.setTimeout(check, 200); }; timer = window.setTimeout(check, 200);
}
export function focusOn(e: HTMLElement) { if (!e.matches('a[href],button,input,select,textarea,[tabindex]')) e.tabIndex = -1; e.focus({ preventScroll: true }); }
