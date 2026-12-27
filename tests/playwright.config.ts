import { defineConfig, devices } from '@playwright/test';
const all = process.env.ALL_BROWSERS === '1';
// Signed-in tests share one local account with a three-monitor limit, use phone emulation that Firefox lacks,
// and need a Secure cookie that WebKit refuses over plain HTTP. The other engines run the signed-out tests.
const signedOut = /@public/;
export default defineConfig({
  testDir: './e2e', workers: 1, fullyParallel: false, timeout: 240_000, retries: 0, reporter: [['list'], ...(process.env.GITHUB_ACTIONS ? [['github'] as const] : []), ['json', { outputFile: 'test-results/results.json' }]], expect: { timeout: 10_000 },
  use: { baseURL: 'http://localhost:5173', trace: 'retain-on-failure', timezoneId: 'Asia/Kolkata', locale: 'en-IN' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {} } }, ...(all ? [{ name: 'firefox', grep: signedOut, use: { ...devices['Desktop Firefox'] } }, { name: 'webkit', grep: signedOut, use: { ...devices['Desktop Safari'] } }] : [])],
  webServer: [
    { command: 'node ../scripts/reset.mjs && pnpm --filter api run db:local && pnpm --filter api run dev --var OLLAMA_URL:off', url: 'http://localhost:8787/v1/health', timeout: 120_000, reuseExistingServer: false },
    { command: 'pnpm --filter web run preview', url: 'http://localhost:5173', timeout: 60_000, reuseExistingServer: false },
  ],
});
