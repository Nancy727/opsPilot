/** Health URL policy. Only provider-assigned hosts with exactly one tenant label are accepted. */
export const DEFAULT_HOST_SUFFIXES = ['vercel.app', 'onrender.com', 'netlify.app'] as const;
export const PROOF_PATH = '/.well-known/opspilot-verification.txt';

export type UrlResult = { ok: true; url: string; host: string } | { ok: false; code: string; message: string };
const bad = (code: string, message: string): UrlResult => ({ ok: false, code, message });

export function validateHealthUrl(raw: string, suffixes: readonly string[] = DEFAULT_HOST_SUFFIXES): UrlResult {
  if (raw.length > 512) return bad('url_too_long', 'Use a URL shorter than 512 characters.');
  // eslint-disable-next-line no-control-regex
  if (/[^\x21-\x7e]/.test(raw) || raw.includes('\\')) return bad('url_characters', 'Remove spaces, backslashes and non-ASCII characters.');
  const m = /^https:\/\/([^/?#]*)([^?#]*)(.*)$/i.exec(raw);
  if (!m) return bad('url_scheme', 'Enter a full HTTPS URL, such as https://my-app.onrender.com/health.');
  const authority = m[1]!, rest = m[3]!;
  const path = m[2] || '/';
  if (authority.includes('@')) return bad('url_credentials', 'Credentials are not allowed in a health URL.');
  if (rest) return bad('url_query', 'Query strings and fragments are not supported.');
  if (authority.includes(':')) return bad('url_port', 'Custom ports are not supported.');
  if (path.includes('%')) return bad('url_encoding', 'Percent-encoded characters are not supported in the path.');
  if (!/^\/[A-Za-z0-9\-._~/!$&'()*+,;=:]*$/.test(path)) return bad('url_path', 'The path contains unsupported characters.');
  if (path.includes('//') || path.split('/').some((s) => s === '.' || s === '..')) return bad('url_traversal', 'The path must not contain empty, "." or ".." segments.');
  const host = authority.toLowerCase();
  const suffix = suffixes.find((s) => host.endsWith('.' + s));
  if (!suffix) return bad('host_unsupported', `This beta monitors public subdomains of ${suffixes.join(', ')}. Custom domains need a reviewed outbound proxy that is not part of this release.`);
  const tenant = host.slice(0, -(suffix.length + 1));
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(tenant)) return bad('host_label', `Use exactly one subdomain, such as my-app.${suffix}.`);
  let parsed: URL;
  try { parsed = new URL(`https://${host}${path}`); } catch { return bad('url_malformed', 'This URL could not be read.'); }
  // The canonical parser must agree with the strict reader above.
  if (parsed.hostname !== host || parsed.pathname !== path || parsed.port || parsed.username) return bad('url_ambiguous', 'This URL can be read in more than one way.');
  return { ok: true, url: parsed.href, host };
}

/** Internal redirect paths accepted after sign-in. */
export function safeReturnPath(p: string | null | undefined): string {
  if (!p || p.length > 200 || !/^\/app(?:\/[A-Za-z0-9_-]+)*$/.test(p)) return '/app';
  return p;
}

export const DISCORD_WEBHOOK = /^https:\/\/discord\.com\/api\/webhooks\/\d{17,20}\/[A-Za-z0-9_-]{60,100}$/;

const RESERVED = new Set(['admin', 'api', 'app', 'status', 'help', 'login', 'auth', 'demo', 'tools', 'privacy', 'limits', 'opspilot', 'support', 'root', 'www', 'health', 'security', 'public', 'null', 'undefined']);
export const isReservedSlug = (s: string) => RESERVED.has(s);
