export const KNOWLEDGE = { maxDocs: 20, maxChunks: 20, words: 400, overlap: 40, candidates: 50, results: 3, wordFloor: 0.1, wordFloorAlone: 0.08, meaningFloor: 0.07 } as const;
const STOP = new Set('a an and are as at be by for from has have i in is it its of on or that the this to was were will with not no you your we our can could should do does did when what why how which if then than there their they he she my me so but into out up down over after before again more most some any all each only same'.split(' '));

/** Terms keep error codes such as ECONNREFUSED, HTTP_500 and TS2307 intact. */
export function terms(text: string): string[] {
  const out = new Set<string>();
  for (const w of text.toLowerCase().match(/[a-z0-9][a-z0-9_.-]*[a-z0-9]|[a-z0-9]/g) ?? []) {
    if (w.length < 2 || w.length > 48 || STOP.has(w)) continue;
    out.add(/^[a-z]{5,}s$/.test(w) && !w.endsWith('ss') ? w.slice(0, -1) : w);
  }
  return [...out];
}
/** Drops markup that could carry behaviour. Rendering is plain text regardless. */
export function safeMarkdown(s: string): string {
  return s.replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/<(script|style|iframe|object|embed|svg)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '').replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\]\(\s*(?:javascript|data|vbscript):[^)]*\)/gi, '](#)')
     
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/g, '').trim();
}
export function chunk(body: string): string[] {
  const sections: string[] = [];
  for (const line of body.split('\n')) { if (/^#{1,6}\s/.test(line) || !sections.length) sections.push(line); else sections[sections.length - 1] += '\n' + line; }
  const out: string[] = [];
  for (const s of sections) {
    if (!s.trim()) continue;
    const words = s.split(/(?<=\s)/);
    for (let i = 0; i < words.length; i += KNOWLEDGE.words - KNOWLEDGE.overlap) { out.push(words.slice(i, i + KNOWLEDGE.words).join('').trim()); if (i + KNOWLEDGE.words >= words.length) break; }
  }
  return out.filter(Boolean);
}
export interface Candidate { chunkId: string; documentId: string; title: string; text: string; signature: string | null; monitorId: string | null; verified: boolean; updatedAt: number; /** Cosine similarity of meaning, when an embedding model is available. */ semantic?: number | null }
export interface Match { sourceId: string; documentId: string; title: string; excerpt: string; updatedAt: number; score: number; components: { fingerprint: number; coverage: number; service: number; verified: number; meaning: number } }
/** Turns cosine similarity into a share of the score. Below 0.2 two texts are unrelated for this kind of model. */
export const meaning = (cos: number | null | undefined) => (cos == null ? 0 : 0.5 * Math.max(0, Math.min(1, (cos - 0.2) / 0.5)));
/** How much of the question a text covers, counting rare words more than common ones. */
export function coverage(question: readonly string[], have: ReadonlySet<string>, common: ReadonlyMap<string, number>, total: number): number {
  const w = (t: string) => Math.log(1 + total / (1 + (common.get(t) ?? 0))); let all = 0, hit = 0; for (const t of question) { const x = w(t); all += x; if (have.has(t)) hit += x; } return all ? hit / all : 0;
}
export const documentCounts = (sets: readonly ReadonlySet<string>[]) => { const n = new Map<string, number>(); for (const s of sets) for (const t of s) n.set(t, (n.get(t) ?? 0) + 1); return n; };
/** `fromLog` asks for a stronger match, because a log line resembles many runbooks a little. */
export function rank(query: { text: string; fingerprint?: string | null; monitorId?: string | null; fromLog?: boolean }, candidates: readonly Candidate[]): Match[] {
  const q = terms(query.text), sets = candidates.map((c) => new Set(terms(c.title + ' ' + c.text))), counts = documentCounts(sets), alone = candidates.every((c) => c.semantic == null);
  const scored = candidates.map((c, i): Match => {
    const components = {
      fingerprint: query.fingerprint && c.signature === query.fingerprint ? 0.5 : 0,
      coverage: 0.3 * coverage(q, sets[i]!, counts, Math.max(candidates.length, KNOWLEDGE.maxDocs)),
      service: query.monitorId && c.monitorId === query.monitorId ? 0.15 : 0, verified: c.verified ? 0.05 : 0, meaning: meaning(c.semantic),
    };
    return { sourceId: c.chunkId, documentId: c.documentId, title: c.title, excerpt: c.text.slice(0, 400), updatedAt: c.updatedAt, components, score: Math.round(Object.values(components).reduce((a, b) => a + b, 0) * 1000) / 1000 };
  // Belonging to the same service is never enough on its own. Something about the content has to match.
  }).filter((m) => m.components.fingerprint > 0 || (query.fromLog ? m.components.meaning >= 0.2 || (q.length > 2 && m.components.coverage >= (alone ? 0.12 : 0.15)) : m.components.meaning >= KNOWLEDGE.meaningFloor || m.components.coverage >= (alone ? KNOWLEDGE.wordFloorAlone : KNOWLEDGE.wordFloor))).sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt || (a.sourceId < b.sourceId ? -1 : 1));
  const seen = new Set<string>();
  return scored.filter((m) => !seen.has(m.documentId) && seen.add(m.documentId)).slice(0, KNOWLEDGE.results);
}
