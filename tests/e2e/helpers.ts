import { expect, type Page } from '@playwright/test';
export const dev = async (p: string, b: unknown = {}) => { const r = await fetch(`http://localhost:8787/dev/${p}`, { method: 'POST', body: JSON.stringify(b) }); if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return (await r.json().catch(() => ({}))) as any; };
export async function signIn(page: Page) { if (!page.url().includes('/login')) await page.goto('/login'); await page.getByRole('button', { name: 'Continue with GitHub' }).click(); await page.getByRole('link', { name: 'Continue as local-developer' }).click(); await page.waitForURL(/\/app/); }
export async function addMonitor(page: Page, name: string, host: string) {
  await page.goto('/app/monitors/new'); await page.getByLabel('Service name').fill(name); await page.getByLabel('Health URL').fill(`https://${host}/health`); await page.getByRole('button', { name: 'Continue to verification' }).click();
  const proof = (await page.getByTestId('token').innerText()).trim(); await dev('target', { host, proof, status: 200, delayMs: 210 }); await page.getByRole('button', { name: 'Check proof file' }).click(); await expect(page.getByRole('heading', { level: 1, name })).toBeVisible(); return page.url().split('/').pop()!.split('?')[0]!;
}
