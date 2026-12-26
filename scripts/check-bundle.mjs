import { readdirSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root = fileURLToPath(new URL('..', import.meta.url)), walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const bad = [/fixture-(?:user|installation)-token/, /Local sign-in stub/, /fixture-webhook/, /-----BEGIN [A-Z ]*PRIVATE KEY-----\n[A-Za-z0-9+/]{40}/, /GITHUB_CLIENT_SECRET=/, /gh[ps]_[A-Za-z0-9]{36}\b/]; let failed = false;
for (const d of ['apps/api/dist', 'apps/web/dist']) for (const f of walk(join(root, d)).filter((f) => /\.(js|html|css|map)$/.test(f))) { const s = readFileSync(f, 'utf8'); for (const r of bad) if (r.test(s)) { console.error(`${f} matches ${r}`); failed = true; } }
const html = readFileSync(join(root, 'apps/web/dist/index.html'), 'utf8'); if (/<script(?![^>]*src=)[^>]*>/.test(html)) { console.error('Inline script found in index.html'); failed = true; }
const initial = [...html.matchAll(/(?:src|href)="(\/[^"]+\.js)"/g)].reduce((n, m) => n + gzipSync(readFileSync(join(root, 'apps/web/dist', m[1]))).length, 0); console.log(`Initial JavaScript: ${(initial / 1024).toFixed(1)} KiB gzip (budget 250)`); if (initial > 250 * 1024) failed = true;
if (failed) process.exit(1); console.log('Bundles contain no fixture code or known secret patterns.');
