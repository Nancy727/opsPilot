import { redact, type Redaction } from './redact';
export const MAX_INPUT_BYTES = 1024 * 1024, MAX_EXCERPT_BYTES = 8 * 1024;

export interface Finding { signature: string; category: string; title: string; lines: number[]; explanation: string; checks: string[]; fix: string; verification: string }
export interface Analysis { findings: Finding[]; redacted: string; redactions: Redaction[]; lineCount: number; message: string }
interface Rule { signature: string; category: string; title: string; re: RegExp; explanation: string | ((m: RegExpExecArray) => string); checks: string[]; fix: string | ((m: RegExpExecArray) => string); verification: string }

const RULES: Rule[] = [
  { signature: 'python_missing_module', category: 'Python', title: 'Python module is not installed', re: /(?:ModuleNotFoundError|ImportError): No module named ['"]?([\w.]+)/,
    explanation: (m) => `Python could not import “${m[1]}” in the environment that ran this process.`,
    checks: ['Confirm which virtual environment or image ran the process.', 'Check that your own dependency file lists the distribution that provides this module. Import names and package names can differ.'],
    fix: 'Add the correct distribution to your dependency file after checking its official documentation, then reinstall. If the module is your own, fix the working directory or package layout.', verification: 'Run the same import with the interpreter used in production.' },
  { signature: 'node_missing_module', category: 'Node.js', title: 'Node.js cannot resolve a module', re: /(?:Cannot find (?:module|package)|Module not found: Error: Can't resolve|ERR_MODULE_NOT_FOUND)[^'"\n]*['"]?([^'"\s]*)/,
    explanation: (m) => m[1] ? `Module resolution failed for “${m[1]}”.` : 'Module resolution failed.',
    checks: ['For a relative path, check spelling, letter case and file extension. Linux hosts are case-sensitive.', 'For a package, check that it is in dependencies and not only devDependencies.', 'Confirm the lockfile was committed and the install step ran.'],
    fix: 'Correct the import path, or declare the dependency your project already intends to use and reinstall from the lockfile.', verification: 'Run a clean install and the production start command.' },
  { signature: 'port_in_use', category: 'Network', title: 'Port is already in use', re: /EADDRINUSE|address already in use/i,
    explanation: 'Another process already listens on the requested port.', checks: ['Look for a second copy of the server or a start script that launches it twice.', 'Check that the port comes from the PORT variable on hosted platforms.'],
    fix: 'Stop the other process or bind to the port your platform assigns.', verification: 'Start the service once and request its health path.' },
  { signature: 'port_not_bound', category: 'Network', title: 'Platform did not detect an open port', re: /no open ports detected|failed to bind to \$?PORT|port scan timeout/i,
    explanation: 'The host waited for the process to listen on a public interface and it did not.', checks: ['Listen on 0.0.0.0, not localhost.', 'Read the port from the PORT environment variable.'],
    fix: 'Bind to 0.0.0.0 and the platform-provided port.', verification: 'The deploy log reports a detected port and the health URL answers.' },
  { signature: 'db_refused', category: 'Database', title: 'Database refused the connection', re: /(?:ECONNREFUSED[^\n]*(?::(?:5432|3306|27017|6379|1433))|could not connect to server|connection to server at .* failed: Connection refused|Can't connect to MySQL server)/i,
    explanation: 'The host answered but nothing accepted a connection on the database port, or the address points to the wrong machine.', checks: ['Check the host and port names in the connection setting. localhost inside a container is the container itself.', 'Confirm the database is running and allows this network.'],
    fix: 'Correct the database address or start the database.', verification: 'Run a trivial query from the same environment.' },
  { signature: 'db_timeout', category: 'Database', title: 'Database connection timed out', re: /(?:timeout (?:expired|exceeded when trying to connect)|remaining connection slots are reserved|too many (?:connections|clients)|SequelizeConnectionAcquireTimeoutError|QueuePool limit|server selection timed? ?out|(?:database|postgres|mysql|mongo\w*)[^\n]{0,80}(?:timed out|ETIMEDOUT))/i,
    explanation: 'A connection could not be obtained in time. The pool may be exhausted, the network may be blocked, or the database may be asleep.', checks: ['Compare open connections with the plan limit.', 'Look for requests that never release a connection.', 'Check firewall and region settings.'],
    fix: 'Release connections reliably and size the pool within the database limit.', verification: 'Connection wait time stays low during normal traffic.' },
  { signature: 'env_missing', category: 'Configuration', title: 'A required environment variable is missing', re: /(?:missing (?:required )?(?:environment variables?|env(?: var(?:iable)?s?)?)|environment variables? ["'`]?\w*["'`]? ?(?:is|are|was) (?:not set|missing|required|undefined)|KeyError: ['"]([A-Z][A-Z0-9_]{2,})['"])[:\s]*["'`]?([A-Z][A-Z0-9_]{2,})?/i,
    explanation: (m) => { const n = m[1] ?? m[2]; return n && /^[A-Z0-9_]+$/.test(n) ? `The process expected ${n}, and it was not set.` : 'The process expected an environment variable that was not set.'; },
    checks: ['Compare variable names, not values, with the previous working release.', 'Check that the variable is set for this environment and not just for previews or local use.'],
    fix: 'Set the variable in your platform settings and restart the service. Never paste its value into a log or ticket.', verification: 'The process starts and the health URL returns the expected status twice in a row.' },
  { signature: 'out_of_memory', category: 'Resources', title: 'Process ran out of memory', re: /(?:JavaScript heap out of memory|OOMKilled|Out of memory: Kill(?:ed)? process|MemoryError\b|exceeded (?:its )?memory limit|exit(?:ed)?(?: with)?(?: code)? 137|signal SIGKILL)/i,
    explanation: 'The process was stopped or failed after exceeding its memory allowance. Exit code 137 can also have other causes.', checks: ['Compare peak memory with the plan limit.', 'Check whether it happened during the build or while serving.', 'Look for unbounded caches or files read whole.'],
    fix: 'Reduce peak memory: stream large files, bound caches and lower build parallelism.', verification: 'Memory stays level through the operation that failed.' },
  { signature: 'cors_blocked', category: 'Browser', title: 'Browser blocked a cross-origin response', re: /blocked by CORS policy|No 'Access-Control-Allow-Origin' header|Cross-Origin Request Blocked/i,
    explanation: 'The browser refused to share a response. A server error without CORS headers can look the same.', checks: ['Open the network panel and check the real status code first.', 'Compare the exact origin, including scheme and port, with the server allowlist.'],
    fix: 'Allow the exact frontend origin on the API. Avoid a wildcard when credentials are used.', verification: 'The preflight and the real request both succeed from the deployed origin.' },
  { signature: 'dns_failure', category: 'Network', title: 'Hostname could not be resolved', re: /(?:ENOTFOUND|EAI_AGAIN|getaddrinfo|Name or service not known|Temporary failure in name resolution|NXDOMAIN|ERR_NAME_NOT_RESOLVED)/i,
    explanation: 'DNS did not return an address for the host.', checks: ['Check the hostname for typing errors and stray scheme or path text.', 'Check whether an internal hostname is being used from outside its network.'],
    fix: 'Correct the hostname or its DNS record.', verification: 'The name resolves from the environment that failed.' },
  { signature: 'build_failed', category: 'Build', title: 'Build command failed', re: /(?:npm ERR! (?:code|errno)|npm error code|ELIFECYCLE|Command ["'`].+["'`] exited with [1-9]\d*|Build failed (?:with|because|😞)|error TS\d{4}:|failed to solve: process|returned a non-zero code: \d+)/,
    explanation: 'A build step ended with an error. The first error above this line usually matters most.', checks: ['Scroll up to the first error rather than the last.', 'Compare the runtime version with your local one.', 'Run the exact build command from a clean checkout.'],
    fix: 'Fix the first reported error, then rebuild.', verification: 'The same command succeeds from a clean checkout.' },
  { signature: 'python_traceback', category: 'Python', title: 'Unhandled Python exception', re: /Traceback \(most recent call last\):/,
    explanation: 'Python stopped on an unhandled exception. The final line of the traceback names it.', checks: ['Read the last line for the exception type.', 'Find the lowest frame that belongs to your code.'],
    fix: 'Handle or correct the condition named in the final traceback line.', verification: 'Repeat the operation and confirm no new traceback appears.' },
  { signature: 'http_5xx', category: 'HTTP', title: 'Server error response', re: /(?:\bHTTP(?:\/\d(?:\.\d)?)?["']?\s+|\bstatus(?:[ _]?code)?["']?\s*[:=]?\s*|\breturned\s+|["']\s)(5\d\d)\b/i,
    explanation: (m) => `A request ended with HTTP ${m[1]}. The server or a proxy in front of it failed to complete the request.`, checks: ['Match the time of this response with the application log.', '502, 503 and 504 often come from a proxy whose upstream is down, starting or slow.'],
    fix: 'Correct the application error recorded at the same time.', verification: 'The same request returns the expected status.' },
  { signature: 'http_4xx', category: 'HTTP', title: 'Client error response', re: /(?:\bHTTP(?:\/\d(?:\.\d)?)?["']?\s+|\bstatus(?:[ _]?code)?["']?\s*[:=]?\s*|\breturned\s+|["']\s)(4\d\d)\b/i,
    explanation: (m) => ({ '401': 'The request was not authenticated.', '403': 'The request was understood but not permitted.', '404': 'The path or resource was not found.', '429': 'A rate limit was reached.' } as Record<string, string>)[m[1]!] ?? `The server rejected the request with HTTP ${m[1]}.`,
    checks: ['Compare the method, path and headers with the API documentation.', 'For 429, honour Retry-After.'], fix: 'Correct the request, or the route or permission it depends on.', verification: 'The same request returns the expected status.' },
];

export function analyse(input: string): Analysis {
  const { text, found } = redact(input);
  const lines = text.split(/\r\n|\n|\r/);
  const hits = new Map<string, Finding>();
  lines.forEach((full, i) => {
    const line = full.length > 2000 ? full.slice(0, 2000) : full;
    for (const r of RULES) {
      const m = r.re.exec(line);
      if (!m) continue;
      const f = hits.get(r.signature);
      if (f) { if (f.lines.length < 50) f.lines.push(i + 1); continue; }
      hits.set(r.signature, { signature: r.signature, category: r.category, title: r.title, lines: [i + 1], explanation: typeof r.explanation === 'string' ? r.explanation : r.explanation(m), checks: r.checks, fix: typeof r.fix === 'string' ? r.fix : r.fix(m), verification: r.verification });
    }
  });
  const order = RULES.map((r) => r.signature);
  // A generic traceback adds nothing when a specific Python rule already matched.
  if (hits.has('python_missing_module') || hits.has('env_missing')) hits.delete('python_traceback');
  const findings = [...hits.values()].sort((a, b) => order.indexOf(a.signature) - order.indexOf(b.signature));
  return { findings, redacted: text, redactions: found, lineCount: lines.length,
    message: findings.length ? `${findings.length} recognised signature${findings.length > 1 ? 's' : ''}` : 'No recognised signature. Include the first error, 20 lines before it, the command that ran and the runtime version.' };
}

/** Byte checks before any text is read. */
export function checkBytes(bytes: Uint8Array): string | null {
  if (bytes.byteLength > MAX_INPUT_BYTES) return 'This input is larger than 1 MiB. Choose the part around the first error.';
  const sig = (...xs: number[]) => xs.every((x, i) => bytes[i] === x);
  if (sig(0x50, 0x4b, 3, 4) || sig(0x1f, 0x8b) || sig(0x42, 0x5a, 0x68) || sig(0x37, 0x7a, 0xbc, 0xaf) || sig(0x52, 0x61, 0x72, 0x21) || sig(0xfd, 0x37, 0x7a, 0x58)) return 'Archives are not accepted. Extract the text file you need.';
  if (bytes.subarray(0, 8192).includes(0)) return 'This looks like a binary file. Choose a UTF-8 text file.';
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return 'This file is not valid UTF-8 text.'; }
  return null;
}
