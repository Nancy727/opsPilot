/** Bundles one TypeScript file and runs it from the project root. */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url)), { buildSync } = createRequire(new URL('../connector/package.json', import.meta.url))('esbuild'), dir = mkdtempSync(join(tmpdir(), 'opspilot-')), file = join(dir, 'run.mjs');
buildSync({ entryPoints: [join(root, process.argv[2])], bundle: true, platform: 'node', format: 'esm', outfile: file, logLevel: 'error' });
const r = spawnSync(process.execPath, [file, ...process.argv.slice(3)], { cwd: root, stdio: 'inherit' }); rmSync(dir, { recursive: true, force: true }); process.exit(r.status ?? 1);
