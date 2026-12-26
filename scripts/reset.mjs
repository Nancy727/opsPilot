import { rmSync } from 'node:fs';
rmSync(new URL('../apps/api/.wrangler/state', import.meta.url), { recursive: true, force: true });
console.log('Local database removed. Run "pnpm db:local" to create it again.');
