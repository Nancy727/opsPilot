import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { checkConfig, round, VERSION, type State } from './loop';
const args = process.argv.slice(2), file = args.find((a) => !a.startsWith('-')) ?? 'opspilot-connector.json', once = args.includes('--once'), log = (m: string) => console.log(`${new Date().toISOString().slice(0, 19)}Z ${m}`);
const SAMPLE = { server: 'https://YOUR-API.workers.dev/v1/hooks/connector', token: 'opc_PASTE_THE_TOKEN_SHOWN_ONCE', jenkins: { url: 'http://localhost:8080', user: 'your-user', apiToken: 'a Jenkins API token', jobs: ['my-app'], allowRebuild: [] }, docker: { logs: false }, prometheus: { url: 'http://localhost:9090', queries: [{ key: 'error_rate', label: 'Error rate', query: 'sum(rate(http_requests_total{status=~"5.."}[5m]))', unit: '/s', warnAbove: 1 }] } };
if (!existsSync(file)) { writeFileSync(file, JSON.stringify(SAMPLE, null, 2) + '\n', { mode: 0o600 }); console.log(`Created ${file}. Fill it in, delete the sections you do not use, then run this again.\nIt will hold passwords, so do not commit it.`); process.exit(1); }
let cfg; try { cfg = checkConfig(JSON.parse(readFileSync(file, 'utf8'))); } catch (e) { console.error(`${file}: ${(e as Error).message}`); process.exit(1); }
const st: State = { sent: new Map(), results: [] }; let wait = 30; log(`OpsPilot connector ${VERSION} started. Press Ctrl+C to stop.`);
for (;;) {
  try { const r = await round(cfg, st); wait = r.next; log(r.summary); } catch (e) { const s = (e as { status?: number }).status; log((e as Error).message); if (s === 401) { console.error('The token was refused. Create a new connector in OpsPilot.'); process.exit(1); } wait = Math.min(600, wait * 2); if (once) process.exitCode = 1; }
  if (once) break; await new Promise((r) => setTimeout(r, wait * 1000));
}
