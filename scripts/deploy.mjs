/** Puts OpsPilot online on Cloudflare's free plan: one address for the site, the API, the database and the models. Safe to run again. */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url)), api = join(root, 'apps/api'), file = join(api, 'wrangler.live.json'), linkFile = join(root, 'live-link.txt'), rehearse = process.argv.includes('--rehearse'), fail = (m) => { console.error(`\n${m}`); process.exit(1); };
const pnpm = (args, o = {}) => spawnSync(`pnpm ${args}`, { cwd: o.cwd ?? api, shell: true, stdio: o.input !== undefined ? ['pipe', 'inherit', 'inherit'] : o.read ? ['inherit', 'pipe', 'pipe'] : 'inherit', input: o.input, encoding: 'utf8', env: { ...process.env, ...o.env } });
const wrangler = (args, o) => pnpm(`exec wrangler ${args}`, o), text = (r) => `${r.stdout ?? ''}${r.stderr ?? ''}`;
const HEADERS = `/*
  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Strict-Transport-Security: max-age=31536000
/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;
const config = (db, origin) => ({
  name: 'opspilot', main: 'src/index.ts', compatibility_date: '2026-12-01', send_metrics: false, workers_dev: true, preview_urls: false, triggers: { crons: ['* * * * *'] }, ai: { binding: 'AI' },
  assets: { directory: '../web/dist', not_found_handling: 'single-page-application', run_worker_first: ['/v1/*'] },
  d1_databases: [{ binding: 'DB', database_name: 'opspilot', database_id: db, migrations_dir: 'migrations' }],
  vars: { ENVIRONMENT: 'production', APP_ORIGIN: origin, API_ORIGIN: origin, MONITOR_CAP: '10', CONNECTOR_CAP: '3', ACTIONS_ENABLED: 'false', FIXES_ENABLED: 'false', ALLOWED_HOST_SUFFIXES: 'vercel.app,onrender.com,netlify.app', RETRY_ALLOWLIST: '[]', AI_ENABLED: 'true', AI_DEADLINE_MS: '25000', AI_MODEL: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', AI_NEURONS_PER_M_INPUT: '26668', AI_NEURONS_PER_M_OUTPUT: '204805', EMBED_MODEL: '@cf/baai/bge-small-en-v1.5', EMBED_NEURONS_PER_M: '1841' },
});
const save = (db, origin) => writeFileSync(file, JSON.stringify(config(db, origin), null, 2) + '\n'), build = () => { if (pnpm('--filter web run build', { cwd: root, env: { VITE_API_ORIGIN: 'same' } }).status !== 0) fail('The site could not be built.'); writeFileSync(join(root, 'apps/web/dist/_headers'), HEADERS); };
if (rehearse) { save('rehearsal', 'http://localhost:8787'); build(); console.log('Built for a local rehearsal.'); process.exit(0); }

console.log('1 of 5  Cloudflare account');
const ask = async (q) => { const rl = createInterface({ input: process.stdin, output: process.stdout }), a = await rl.question(q); rl.close(); return a.trim(); };
// Only what a deployment needs. Billing, DNS and email are not requested.
const SCOPES = 'account:read user:read workers:write workers_scripts:write d1:write ai:write'; const signedIn = () => !/not authenticated|not logged in/i.test(text(wrangler('whoami', { read: true })));
while (!signedIn()) { await ask('\nPress Enter when you are ready. Your browser opens, and you have two minutes to sign in\n(or create a free account) and press Allow. No card is needed. '); if (wrangler(`login --scopes ${SCOPES}`).status !== 0) console.log('\nThat did not finish. If you were creating an account, finish that first and try again.'); }
console.log('2 of 5  Database');
const list = () => { const o = text(wrangler('d1 list --json', { read: true })), i = o.indexOf('['); try { return JSON.parse(o.slice(i, o.lastIndexOf(']') + 1)); } catch { return fail(`Cloudflare did not list the databases:\n${o}`); } };
let db = list().find((x) => x.name === 'opspilot'); if (!db) { if (wrangler('d1 create opspilot', { read: true }).status !== 0) fail('The database could not be created. Is your Cloudflare email address confirmed?'); db = list().find((x) => x.name === 'opspilot'); } if (!db) fail('The database was not found after it was created.');
const old = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).vars.APP_ORIGIN : 'https://opspilot.invalid'; save(db.uuid, old);
if (wrangler('d1 migrations apply DB --remote -c wrangler.live.json', { env: { CI: '1' } }).status !== 0) fail('The database could not be prepared.');
console.log('3 of 5  Building the site'); build();
console.log('4 of 5  Going online');
const deploy = () => { const d = mkdtempSync(join(tmpdir(), 'opspilot-')), out = join(d, 'out.json'), r = wrangler('deploy -c wrangler.live.json', { env: { WRANGLER_OUTPUT_FILE_PATH: out } }); if (r.status !== 0) fail('Cloudflare refused the deployment. The message above says why.'); const e = readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.type === 'deploy'); rmSync(d, { recursive: true, force: true }); const u = (e?.targets ?? []).find((t) => /workers\.dev/.test(t)); return u ? new URL(/^https?:/.test(u) ? u : `https://${u}`).origin : null; };
let origin = deploy(); if (!origin) fail('Cloudflare did not report the address. Open the Workers page in your dashboard to see it.'); if (origin !== old) { save(db.uuid, origin); deploy(); }
const names = text(wrangler('secret list -c wrangler.live.json', { read: true })), secret = (n, v) => { if (wrangler(`secret put ${n} -c wrangler.live.json`, { input: v }).status !== 0) fail(`${n} could not be stored.`); };
if (!names.includes('DATA_ENCRYPTION_KEY')) secret('DATA_ENCRYPTION_KEY', randomBytes(32).toString('base64url'));
console.log('5 of 5  Checking the live site');
let ok = false; if (origin !== old) console.log('A new address can take a few minutes to start answering.'); for (let i = 0; i < 160 && !ok; i++) { ok = await fetch(`${origin}/v1/health`).then((r) => r.ok, () => false); if (!ok) await new Promise((r) => setTimeout(r, 3000)); } if (!ok) fail(`The site is deployed at ${origin}, but its health check does not answer yet. Try the address in a few minutes.`);
const x = await fetch(`${origin}/v1/public/explain`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Error: ENOSPC: no space left on device, write\n    at Object.writeFileSync (node:fs:2430:20)' }) }).then((r) => r.json(), () => null), a = x?.data;
writeFileSync(linkFile, `${origin}\nmodel answered: ${a?.engine ?? 'no'}\nsearch: ${a?.search ?? 'no'}\n${a?.note ?? ''}\n`); console.log(`\nOpsPilot is live:  ${origin}\nTry the AI:        ${origin}/ai\nLanguage model:    ${a?.engine === 'ai' ? `answered in ${(a.milliseconds / 1000).toFixed(1)} s` : (a?.note ?? 'no answer')}\nSearch by meaning: ${a?.search === 'meaning' ? 'on' : 'off'}`);
if (!names.includes('GITHUB_CLIENT_SECRET')) {
  console.log(`\nOptional: sign-in with GitHub\nThe AI page and the demo work without it. To let people sign in, open https://github.com/settings/applications/new and enter:\n  Homepage URL                ${origin}\n  Authorization callback URL  ${origin}/v1/auth/github/callback\nThen generate a client secret there. Press Enter to skip.`);
  const id = await ask('Client ID: '), s = id ? await ask('Client secret: ') : ''; if (id && s) { secret('GITHUB_CLIENT_ID', id); secret('GITHUB_CLIENT_SECRET', s); console.log('Sign-in is on.'); } else console.log('Skipped. Run this again any time to add it.');
}
