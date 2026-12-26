import { FACTS, TOPICS, type Topic } from './registry';
export type Intent =
  | { kind: 'greet' | 'thanks' | 'bye' | 'tour' | 'page' | 'find' | 'health' | 'who' | 'unknown' }
  | { kind: 'go' | 'how'; topic: Topic; also: Topic[] } | { kind: 'fact'; text: string; see?: string } | { kind: 'choose'; topics: Topic[] };
const FILL = new Set('a an the to me my i you is are it of for on in at this that do does can could would please s im want need where how what which find show open take go get see view look click button page section setting option feature help with and or be'.split(' '));
export const words = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(Boolean);
/** Forgives a plural, one slip in words of five letters or more, and two in words of nine or more. */
export function near(a: string, b: string): boolean {
  if (a === b) return true; const short = Math.min(a.length, b.length); if (short > 2 && (a + 's' === b || b + 's' === a)) return true;
  const allow = short >= 9 ? 2 : short >= 5 ? 1 : 0; if (!allow || Math.abs(a.length - b.length) > allow) return false;
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i ? (j ? 0 : i) : j)));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) { d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1); }
  return d[a.length]![b.length]! <= allow;
}
/** Longer phrases score higher, so "delete monitor" beats "monitors". */
export function score(q: string[], key: string): number {
  const k = words(key); let hit = 0, exact = 0; for (const w of k) { const e = q.includes(w); if (e || q.some((x) => near(x, w))) hit++; if (e) exact++; }
  if (hit < k.length) return 0; const run = ` ${q.join(' ')} `.includes(` ${k.join(' ')} `) ? 0.5 : 0; return k.length * 2 + exact * 0.25 + run;
}
const best = (q: string[], keys: string[]) => Math.max(0, ...keys.map((k) => score(q, k)));
export function match(raw: string): Intent {
  const input = raw.slice(0, 200), text = input.toLowerCase().trim(), q = [...new Set(words(input))], core = q.filter((w) => !FILL.has(w)); if (!q.length) return { kind: 'unknown' };
  if (/\b(tour|show me around|walk me through|get(ting)? started|new here)\b/.test(text)) return { kind: 'tour' };
  if (/\b(this|current) (page|screen)\b|\bwhere am i\b|\bwhat (is|can i do) (this|here)\b/.test(text)) return { kind: 'page' };
  if (/^(find a feature|find something|what can you do|help|help me|i need help)\W*$/.test(text)) return { kind: 'find' };
  if (/\b(who|what) are you\b|\byour name\b|\bare you (an? )?(ai|bot|human|real)\b/.test(text)) return { kind: 'who' };
  if (/\b(everything|all|anything|something|services?) (is )?(ok|okay|fine|good|broken|wrong|down|healthy|up)\b|\bhow (are|is) (my|everything|things)\b/.test(text)) return { kind: 'health' };
  const ranked = TOPICS.map((t) => ({ t, s: best(q, t.keys) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s), fact = FACTS.map((f) => ({ f, s: best(q, f.keys) })).sort((a, b) => b.s - a.s)[0]!, top = ranked[0];
  if (fact.s > 0 && fact.s >= (top?.s ?? 0)) return { kind: 'fact', text: fact.f.text, ...(fact.f.see ? { see: fact.f.see } : {}) };
  if (!top) { if (/\b(hi|hello|hey|namaste|morning|evening)\b/.test(text)) return { kind: 'greet' }; if (/\b(thanks|thank|thx|cheers|awesome|great|nice|perfect)\b/.test(text)) return { kind: 'thanks' }; if (/\b(bye|goodbye|see you|good night)\b/.test(text)) return { kind: 'bye' }; return core.length ? { kind: 'unknown' } : { kind: 'find' }; }
  const ties = ranked.filter((x) => top.s - x.s < 0.2); if (ties.length > 1 && ties.length < 5) return { kind: 'choose', topics: ties.map((x) => x.t) }; if (ties.length >= 5) return { kind: 'find' };
  const go = /\b(where|find|take me|bring me|go to|goto|open|show me|navigate|jump|get to|locate|see)\b/.test(text), explain = /\b(what|why|how does|how do(es)? .* work|explain|mean|work|works)\b/.test(text);
  return { kind: go || (!explain && !/\bhow\b/.test(text)) ? 'go' : 'how', topic: top.t, also: ranked.slice(1, 3).map((x) => x.t) };
}
