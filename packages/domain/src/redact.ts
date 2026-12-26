export interface Redaction { kind: string; line: number }
const RULES: [string, RegExp, string][] = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[REDACTED PRIVATE KEY]'],
  ['connection string', /\b((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|mssql|https?|ftp):\/\/)[^\s:/@'"]{0,200}:[^\s@'"]{1,500}@[^\s'"]+/gi, '$1[REDACTED]'],
  ['authorization header', /\b((?:proxy-)?authorization["']?\s*[:=]\s*["']?)(?:(?:bearer|basic|token|digest)\s+)?[^\s"',;]+/gi, '$1[REDACTED]'],
  ['bearer token', /\b(bearer\s+)[A-Za-z0-9\-._~+/]{8,}=*/gi, '$1[REDACTED]'],
  ['cookie', /\b((?:set-)?cookie["']?\s*[:=]\s*)[^\r\n]+/gi, '$1[REDACTED]'],
  ['JSON web token', /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,4000}\.[A-Za-z0-9_-]{8,8000}\.[A-Za-z0-9_-]*/g, '[REDACTED JWT]'],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})/g, '[REDACTED TOKEN]'],
  ['cloud key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, '[REDACTED KEY]'],
  ['provider token', /\b(?:sk|pk|rk|whsec)[-_](?:live[-_]|test[-_]|proj[-_]|ant[-_])?[A-Za-z0-9_-]{16,}/g, '[REDACTED TOKEN]'],
  ['Slack token', /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g, '[REDACTED TOKEN]'],
  ['Google key', /\bAIza[A-Za-z0-9_-]{30,}/g, '[REDACTED KEY]'],
  ['npm token', /\bnpm_[A-Za-z0-9]{30,}/g, '[REDACTED TOKEN]'],
  ['Telegram token', /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g, '[REDACTED TOKEN]'],
  ['webhook URL', /https:\/\/(?:discord(?:app)?\.com\/api\/webhooks|hooks\.slack\.com\/services)\/[^\s"']+/gi, '[REDACTED WEBHOOK]'],
  ['secret value', /(?<![A-Za-z0-9_-])([A-Za-z0-9_-]{0,60}?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|session[_-]?id)[A-Za-z0-9_-]{0,60}["']?\s*[:=]\s*)(?!\[REDACTED)(?:"[^"\r\n]+"|'[^'\r\n]+'|[^\s"',;&]+)/gi, '$1[REDACTED]'],
  ['email', /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,5}\b/g, '[REDACTED EMAIL]'],
];
/** Best-effort. Unusual secret formats can survive, and every surface that uses this says so. */
export function redact(input: string): { text: string; found: Redaction[] } {
  let text = input;
  const found: Redaction[] = [];
  for (const [kind, re, to] of RULES) {
    text = text.replace(re, (...a: unknown[]) => {
      const groups = a.slice(1, -2), off = a[a.length - 2] as number, all = a[a.length - 1] as string;
      let line = 1;
      for (let i = all.indexOf('\n'); i >= 0 && i < off; i = all.indexOf('\n', i + 1)) line++;
      found.push({ kind, line });
      // Keep line numbering stable when a multi-line secret is removed.
      const pad = '\n'.repeat(((a[0] as string).match(/\n/g) ?? []).length);
      return to.replace('$1', typeof groups[0] === 'string' ? groups[0] : '') + pad;
    });
  }
  return { text, found };
}
