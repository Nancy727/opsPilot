export const KNOWLEDGE = { maxDocs: 20, maxChunks: 20, words: 400, overlap: 40, candidates: 50, results: 3, floor: 0.25 } as const;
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
    // eslint-disable-next-line no-control-regex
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
export interface Candidate { chunkId: string; documentId: string; title: string; text: string; signature: string | null; monitorId: string | null; verified: boolean; updatedAt: number }
export interface Match { sourceId: string; documentId: string; title: string; excerpt: string; updatedAt: number; score: number; components: { fingerprint: number; coverage: number; service: number; verified: number } }
export function rank(query: { text: string; fingerprint?: string | null; monitorId?: string | null }, candidates: readonly Candidate[]): Match[] {
  const q = terms(query.text);
  const scored = candidates.slice(0, KNOWLEDGE.candidates).map((c): Match => {
    const have = new Set(terms(c.title + ' ' + c.text));
    const components = {
      fingerprint: query.fingerprint && c.signature === query.fingerprint ? 0.5 : 0,
      coverage: q.length ? (0.3 * q.filter((t) => have.has(t)).length) / q.length : 0,
      service: query.monitorId && c.monitorId === query.monitorId ? 0.15 : 0, verified: c.verified ? 0.05 : 0,
    };
    return { sourceId: c.chunkId, documentId: c.documentId, title: c.title, excerpt: c.text.slice(0, 400), updatedAt: c.updatedAt, components, score: Math.round((components.fingerprint + components.coverage + components.service + components.verified) * 1000) / 1000 };
  }).filter((m) => m.score > KNOWLEDGE.floor && (m.components.fingerprint > 0 || m.components.coverage > 0)).sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt || (a.sourceId < b.sourceId ? -1 : 1));
  const seen = new Set<string>();
  return scored.filter((m) => !seen.has(m.documentId) && seen.add(m.documentId)).slice(0, KNOWLEDGE.results);
}
