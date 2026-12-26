/** Applies migrations to the local database without asking. It never touches a remote database. */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const r = spawnSync('pnpm exec wrangler d1 migrations apply DB --local -c wrangler.dev.jsonc', { cwd: fileURLToPath(new URL('../apps/api', import.meta.url)), shell: true, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, CI: '1' } });
process.exit(r.status ?? 1);
