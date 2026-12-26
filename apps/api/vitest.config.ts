import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  plugins: [cloudflareTest(async () => ({ main: './dev/index.ts', miniflare: { compatibilityDate: '2026-12-01', d1Databases: ['DB'], bindings: { ENVIRONMENT: 'local', APP_ORIGIN: 'https://app.test', API_ORIGIN: 'https://api.test', MONITOR_CAP: '10', MIGRATIONS: await readD1Migrations('./migrations') } } }))],
  test: { include: ['test/**/*.test.ts'], setupFiles: ['./test/setup.ts'], testTimeout: 30_000 },
});
