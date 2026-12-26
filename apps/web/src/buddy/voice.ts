import { useSyncExternalStore } from 'react';
/**
 * Buddy's spoken replies, using voices installed on the device. Voices that would send text to an online
 * service are never used, because replies can contain service names. No microphone is involved.
 */
const synth = (): SpeechSynthesis | null => { try { return window.speechSynthesis ?? null; } catch { return null; } };
const FRIENDLY = /aria|jenny|zira|heera|neerja|samantha|ava|serena|karen|moira/i;
type V = Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService'>;
export function choose<T extends V>(all: readonly T[], lang: string): T | null {
  const rate = (v: V) => (v.lang.replace('_', '-').toLowerCase() === lang.toLowerCase() ? 2 : 0) + (FRIENDLY.test(v.name) ? 3 : 0);
  return all.filter((v) => v.localService && /^en\b/i.test(v.lang.replace('_', '-'))).sort((a, b) => rate(b) - rate(a))[0] ?? null;
}
export const spoken = (t: string) => t.replace(/[“”"]/g, '').replace(/OpsPilot/g, 'Ops Pilot').replace(/\s+/g, ' ').trim();
let talking = false, turn = 0; const subs = new Set<() => void>(), set = (v: boolean) => { if (v !== talking) { talking = v; subs.forEach((f) => f()); } };
export const isTalking = () => talking;
export const useTalking = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, isTalking);
export function hush() { turn++; set(false); try { synth()?.cancel(); } catch { /* nothing was playing */ } }
/** Some browsers list their voices late, so the first call may wait a moment. */
async function voices(s: SpeechSynthesis) { for (let i = 0; i < 10; i++) { const v = s.getVoices(); if (v.length) return v; await new Promise((r) => setTimeout(r, 100)); } return []; }
let keep: SpeechSynthesisUtterance | null = null;
export async function speak(text: string) {
  hush(); const s = synth(); if (!s || document.hidden) return; const mine = turn, v = choose(await voices(s), navigator.language); if (!v || mine !== turn) return;
  try {
    const u = new SpeechSynthesisUtterance(spoken(text)); u.voice = v; u.lang = v.lang; u.rate = 1.04; u.pitch = 1.25; const end = () => { if (mine === turn) set(false); }; u.onstart = () => { if (mine === turn) set(true); }; u.onend = end; u.onerror = end;
    keep = u; s.speak(keep); // Held in a variable because Chrome can drop an utterance, and its end event, during clean-up.
  } catch { set(false); }
}
if (typeof window !== 'undefined') { synth()?.getVoices(); addEventListener('pagehide', hush); }
