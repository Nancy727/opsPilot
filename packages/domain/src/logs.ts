import { analyse, type Finding } from './analyse';
import { redact } from './redact';
/** Turns a raw CI or container log into bounded, redacted evidence. Every line number refers to the text that was retrieved. */
export interface Location { path: string; line: number; column: number | null; logLine: number; message: string }
export type HintKind = 'rename' | 'const' | 'import';
/** A correction the compiler or linter itself printed. Nothing here is guessed. */
export interface Hint { kind: HintKind; path: string; line: number; from: string; to: string | null; logLine: number; message: string }
export interface LogReport { totalLines: number; excerpt: string; excerptStart: number; excerptEnd: number; errorLine: number | null; errorText: string | null; findings: Finding[]; locations: Location[]; hints: Hint[]; signature: string | null; redactions: number; stage: string | null }
export const EXCERPT_BYTES = 6 * 1024;
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g, STAMP = /^\ufeff?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z ?/;
const clean = (l: string) => l.replace(ANSI, '').replace(STAMP, '').replace(/\r$/, '').slice(0, 2000);
const IGNORED = /(?:^|\/)(?:node_modules|site-packages|dist-packages|\.pnpm|\.yarn|\.cargo\/registry|go\/pkg\/mod)\/|^(?:\/usr|\/opt|\/lib|node:|internal\/|<)/;
/** Removes the runner's checkout folder. A path that still leaves the repository is rejected. */
export function repoPath(p: string): string | null {
  let s = p.replace(/\\/g, '/').replace(/^file:\/\//, '');
  s = s.replace(/^\/home\/runner\/work\/[^/]+\/[^/]+\//, '').replace(/^[A-Za-z]:\/a\/[^/]+\/[^/]+\//, '').replace(/^\/__w\/[^/]+\/[^/]+\//, '').replace(/^.*\/workspace\/[^/]+(?:@\d+)?\//, '').replace(/^\/(?:app|src|code|workspace|usr\/src\/app)\//, '').replace(/^\.\//, '');
  return !s || IGNORED.test(s) || s.startsWith('/') || /^[A-Za-z]:/.test(s) || s.split('/').includes('..') || !/^[\w.@()[\]+ -]+(?:\/[\w.@()[\]+ -]+)*\.[A-Za-z0-9]{1,8}$/.test(s) ? null : s;
}
const EXT = '(?:[cm]?[jt]sx?|py|go|rs|java|kt|rb|php|cs|c|cc|cpp|h|hpp|vue|svelte|scss|css|ya?ml|json|toml|tf|sh)';
const LOC: RegExp[] = [
  new RegExp(`((?:[A-Za-z]:)?[\\w./\\\\@()\\[\\]+-]{1,300}\\.${EXT})\\((\\d{1,6}),(\\d{1,5})\\)`),
  /File "([^"]{1,300}\.py)", line (\d{1,6})/,
  new RegExp(`((?:[A-Za-z]:)?[\\w./\\\\@\\[\\]+-]{1,300}\\.${EXT}):(\\d{1,6})(?::(\\d{1,5}))?(?!\\d)`),
];
const GENERIC = /process completed with exit code|command failed with exit code|exited with (?:code )?\d+|script returned exit code|ELIFECYCLE|npm (?:ERR!|error) (?:code|errno|path|command|A complete log)|Finished: FAILURE|see above|elide/i;
const WEIGHT: [RegExp, number][] = [[/\berror\s+TS\d{4}:/, 6], [/\berror(?:\[E\d{4}\])?:\s*\S/, 5], [/^\s*(?:[A-Z]\w*(?:Error|Exception|Failure))\b[:\s]/, 6], [/\b(?:[A-Z]\w*(?:Error|Exception))\b:\s/, 5], [/^##\[error\]/, 4], [/\bFAIL(?:ED)?\b/, 4], [/\b(?:fatal|panic):/i, 5], [/Cannot find (?:module|package)|No module named|command not found|denied|ENOENT|ECONNREFUSED|OOMKilled|heap out of memory/i, 5], [/^\s*(?:npm (?:ERR!|error)|ERROR|Error)\b/, 3], [/\berror\b/i, 1]];
const weigh = (l: string) => (GENERIC.test(l) ? 0 : Math.max(0, ...WEIGHT.map(([r, w]) => (r.test(l) ? w : 0))));
/** Same failure, same signature: volatile parts such as numbers, hashes and quoted values are removed first. */
export function signatureOf(line: string): string {
  const s = line.toLowerCase().replace(/\[redacted[^\]]*\]/g, '').replace(/https?:\/\/\S+/g, 'u').replace(/\b[0-9a-f]{7,64}\b/g, 'h').replace(/\d+/g, 'n').replace(/\s+/g, ' ').trim().slice(0, 300);
  let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return `log_${(h >>> 0).toString(16).padStart(8, '0')}`;
}
function locationsOf(lines: string[]): Location[] {
  const out: Location[] = [], seen = new Set<string>(); let header: string | null = null;
  lines.forEach((l, i) => {
    // ESLint and Stylelint print the file once, then "  12:7  error  …" under it.
    const alone = /^\s*((?:[A-Za-z]:)?[\w./\\@()[\]+-]+\.[A-Za-z]{1,6})\s*$/.exec(l); if (alone) header = repoPath(alone[1]!);
    const under = header && /^\s+(\d{1,6}):(\d{1,5})\s+(?:error|✖)\s+(.+)$/.exec(l); let found: Location | null = null;
    if (under) found = { path: header!, line: Number(under[1]), column: Number(under[2]), logLine: i + 1, message: under[3]!.trim().slice(0, 300) };
    else for (const r of LOC) { const m = r.exec(l), p = m && repoPath(m[1]!); if (p && Number(m[2]) > 0) { const rest = l.slice(m.index + m[0].length).replace(/^[\s:)\],-]+/, ''), py = /^File "/.test(m[0]); found = { path: p, line: Number(m[2]), column: m[3] ? Number(m[3]) : null, logLine: i + 1, message: (py ? lines.slice(i + 1).find((x) => /^\s*\w*(?:Error|Exception)\b/.test(x)) ?? l : rest || l).trim().slice(0, 300) }; break; } }
    if (found) { const k = `${found.path}:${found.line}`; if (!seen.has(k)) { seen.add(k); out.push(found); } }
  });
  return out.slice(0, 40);
}
function hintsOf(lines: string[], locs: Location[]): Hint[] {
  const out: Hint[] = [], add = (h: Omit<Hint, 'message'>, message: string) => { if (!out.some((x) => x.path === h.path && x.line === h.line && x.from === h.from)) out.push({ ...h, message: message.trim().slice(0, 300) }); };
  lines.forEach((l, i) => {
    const here = locs.find((x) => x.logLine === i + 1), mean = /(?:Property|name|member named|export named|attribute|import name)\s+['"‘]([A-Za-z_$][\w$]*)['"’][^?]{0,200}Did you mean:?\s*(?:to access\s*)?['"‘]([A-Za-z_$][\w$]*)['"’]\?/i.exec(l);
    if (mean && mean[1] !== mean[2]) {
      // A Python traceback names the file above the message; the lowest project frame is the one to change.
      const py = /^\s*\w*Error\b/.test(l) ? [...locs].reverse().find((x) => x.logLine <= i && i - x.logLine < 12 && x.path.endsWith('.py')) : undefined, at = here ?? py;
      if (at) add({ kind: 'rename', path: at.path, line: at.line, from: mean[1]!, to: mean[2]!, logLine: i + 1 }, l);
    }
    const konst = /['"]([A-Za-z_$][\w$]*)['"] is never reassigned\. Use 'const' instead/.exec(l); if (konst && here) add({ kind: 'const', path: here.path, line: here.line, from: konst[1]!, to: null, logLine: i + 1 }, l);
    const mod = /(?:Cannot find module|Can't resolve|Could not resolve|Failed to resolve import)\s+['"](\.{1,2}\/[^'"]{1,200})['"]/.exec(l); if (mod && here) add({ kind: 'import', path: here.path, line: here.line, from: mod[1]!, to: null, logLine: i + 1 }, l);
  });
  return out.slice(0, 6);
}
export function readLog(raw: string): LogReport {
  const red = redact(raw.split('\n').map(clean).join('\n')), lines = red.text.split('\n'); while (lines.length > 1 && !lines[lines.length - 1]) lines.pop();
  let best = 0, at = -1; lines.forEach((l, i) => { const w = weigh(l); if (w > best) { best = w; at = i; } });
  if (at < 0) at = lines.findIndex((l) => GENERIC.test(l));
  const mid = at < 0 ? lines.length - 1 : at; let from = Math.max(0, mid - 12), to = Math.min(lines.length, mid + 28); const size = () => new TextEncoder().encode(lines.slice(from, to).join('\n')).length;
  while (size() > EXCERPT_BYTES && to - from > 1) { if (to - mid > mid - from || from >= mid) to--; else from++; }
  const locations = locationsOf(lines), near = [...locations].sort((a, b) => Math.abs(a.logLine - 1 - mid) - Math.abs(b.logLine - 1 - mid)), excerpt = lines.slice(from, to).join('\n').slice(0, EXCERPT_BYTES), errorText = at < 0 ? null : lines[at]!.replace(/^##\[error\]/, '').trim().slice(0, 400);
  const scan = analyse(lines.slice(Math.max(0, mid - 60), mid + 60).join('\n')), shift = Math.max(0, mid - 60), findings = scan.findings.map((f) => ({ ...f, lines: f.lines.map((n) => n + shift) })).slice(0, 5);
  let stage: string | null = null; for (let i = 0; i <= mid; i++) { const m = /^\[Pipeline\] \{ \((.{1,80})\)$/.exec(lines[i]!); if (m) stage = m[1]!; }
  return { totalLines: lines.length, excerpt, excerptStart: from + 1, excerptEnd: to, errorLine: at < 0 ? null : at + 1, errorText, findings, locations: near.slice(0, 8), hints: hintsOf(lines, locations), signature: findings.find((f) => !['build_failed', 'http_4xx', 'http_5xx', 'python_traceback'].includes(f.signature))?.signature ?? (errorText ? signatureOf(errorText) : null), redactions: red.found.length, stage };
}
