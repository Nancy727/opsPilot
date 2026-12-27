import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { dev, signIn } from './helpers';
const OUT = process.env.SHOTS, shot = async (p: Page, n: string) => { if (OUT) await p.screenshot({ path: `${OUT}/${n}.png` }); };
// Colours are measured after fades have ended. Slower browsers were caught half way.
const axe = async (p: Page, n: string) => { await p.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)); const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze(); expect(r.violations.map((v) => `${n}: ${v.id} ${v.nodes.slice(0, 3).map((x) => x.target + ' ' + (x.any[0]?.message ?? '')).join(' | ')}`)).toEqual([]); };
const buddy = (p: Page) => p.getByRole('complementary', { name: 'Pilot Buddy' }), ring = (p: Page) => p.getByTestId('buddy-ring');
const open = async (p: Page) => { await p.getByRole('button', { name: 'Talk to Pilot Buddy' }).click(); await expect(p.getByLabel('Ask Pilot Buddy')).toBeFocused(); };
const ask = async (p: Page, q: string) => { if (!(await p.getByLabel('Ask Pilot Buddy').isVisible())) await open(p); await p.getByLabel('Ask Pilot Buddy').fill(q); await p.getByLabel('Ask Pilot Buddy').press('Enter'); };
/** The ring must sit on the control it claims to show, inside the window. */
const rings = async (p: Page, id: string) => { await expect(ring(p)).toBeVisible(); await expect.poll(() => p.evaluate((i) => { const a = document.getElementById(i)?.getBoundingClientRect(), b = document.querySelector('[data-testid=buddy-ring]')?.getBoundingClientRect(); return !!a && !!b && Math.abs(a.left - 6 - b.left) < 3 && Math.abs(a.top - 6 - b.top) < 3 && a.bottom > 50 && a.top < innerHeight - 20; }, id), { message: id }).toBe(true); };

test('Pilot Buddy guides signed-out visitors without any network call @public', async ({ page }) => {
  const sent: string[] = []; page.on('request', (r) => { if (!r.url().startsWith('http://localhost:5173')) sent.push(r.url()); }); await page.goto('/');
  await expect(page.getByRole('button', { name: /pause motion|resume motion/i })).toHaveCount(0); await expect(buddy(page).getByText('Hi, I’m Pilot Buddy.', { exact: false })).toBeVisible(); await shot(page, 'buddy-hello');
  await open(page); for (const c of ['Tour OpsPilot', 'Find a feature', 'How this page works']) await expect(page.getByRole('button', { name: c })).toBeVisible(); await axe(page, 'buddy open'); await shot(page, 'buddy-open');
  await page.getByRole('button', { name: 'How this page works' }).click(); await expect(page.getByRole('log')).toContainText('Welcome:');
  await ask(page, 'where is dark mode?'); await rings(page, 'theme-toggle'); await expect(ring(page)).toHaveCount(0, { timeout: 8000 });
  await ask(page, 'take me to the log analyser'); await expect(page).toHaveURL(/tools\/logs/); await rings(page, 'analyser'); await shot(page, 'buddy-ring');
  await ask(page, 'where do I find incidents'); await expect(page).toHaveURL(/login\?returnTo=%2Fapp%2Fincidents/); await expect(buddy(page)).toContainText('Sign in here first');
  await ask(page, 'write me a poem'); await expect(buddy(page)).toContainText('I don’t know that one'); await page.getByLabel('Ask Pilot Buddy').press('Escape'); await expect(page.getByRole('button', { name: 'Talk to Pilot Buddy' })).toBeFocused();
  await page.goto('/status/anything'); await page.waitForTimeout(800); await expect(buddy(page)).toHaveCount(0); expect(sent.filter((u) => !u.includes('/v1/public/') && !u.includes('/status'))).toEqual([]);
});
test('Pilot Buddy opens real pages, panels and controls in the workspace', async ({ page }) => {
  await signIn(page); await dev('advance', { minutes: 1 }); await ask(page, 'open monitor settings');
  const writes: string[] = []; page.on('request', (r) => { if (r.url().includes(':8787') && !['GET', 'OPTIONS'].includes(r.method())) writes.push(`${r.method()} ${r.url()}`); });
  const which = buddy(page).getByRole('button', { name: /Storefront|Payments|Shop|Portfolio/i }).first(); await expect(buddy(page).getByText(/Which service|don’t have one yet|Here are this monitor/).first()).toBeVisible(); if (await which.isVisible()) { await which.click(); await expect(page).toHaveURL(/monitors\/[0-9a-f-]{8}/); await rings(page, 'monitor-settings'); await ask(page, 'where do I pause this monitor'); await rings(page, 'pause-monitor'); }
  for (const [q, id, url] of [['take me to discord', 'add-discord', 'integrations'], ['where can I export my data', 'your-data', 'settings'], ['schedule maintenance', 'maintenance', 'status'], ['where do I sign out', 'sign-out', 'app'], ['search knowledge', 'knowledge-search', 'knowledge'], ['create a board', 'new-board', 'boards']] as const) { await ask(page, q); await expect(page, q).toHaveURL(new RegExp(url)); await rings(page, id); }
  await expect(page.getByRole('log')).toContainText('You can create a board here.'); const log = await page.getByRole('log').innerText(); expect(log.lastIndexOf('create a board here')).toBeGreaterThan(log.lastIndexOf('You: create a board')); await shot(page, 'buddy-workspace'); await ask(page, 'add a runbook'); await expect(page.getByLabel('Markdown')).toBeVisible(); await shot(page, 'buddy-runbook'); await page.keyboard.press('Escape');
  await page.goto('/app'); await ask(page, 'is everything ok?'); await expect(page.getByRole('log')).toContainText(/All clear|active|healthy|monitoring anything|missing/);
  await ask(page, 'tour'); await expect(buddy(page)).toContainText('Stop 1 of 12'); for (let i = 2; i <= 12; i++) { await page.getByRole('button', { name: 'Next stop' }).click(); await expect(buddy(page).getByText(`Stop ${i} of 12`, { exact: false }).last()).toBeVisible(); } await page.getByRole('button', { name: 'Finish' }).click(); await expect(buddy(page)).toContainText('That’s the tour!'); expect(writes).toEqual([]);
  await page.goto('/app/settings'); await expect(page.getByLabel('Motion')).toHaveCount(0); await page.getByRole('combobox', { name: 'Pilot Buddy' }).selectOption('small'); expect((await page.getByRole('button', { name: 'Talk to Pilot Buddy' }).boundingBox())!.width).toBeLessThan(60); await page.getByRole('combobox', { name: 'Pilot Buddy' }).selectOption('on');
});
test('Pilot Buddy stays out of the way on a phone @public', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/tools/logs'); const b = page.getByRole('button', { name: 'Talk to Pilot Buddy' }); await expect(b).toBeVisible(); await page.getByLabel('Log or error text').focus(); await expect(b).toBeHidden(); await page.getByLabel('Log or error text').blur(); await expect(b).toBeVisible();
  await ask(page, 'where is the demo'); await expect(page).toHaveURL(/demo/); await expect(page.getByLabel('Ask Pilot Buddy')).toBeHidden(); await rings(page, 'demo-controls'); await expect(buddy(page)).toContainText('Press Play'); await shot(page, 'buddy-phone'); await page.setViewportSize({ width: 320, height: 568 }); await open(page); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320); await axe(page, 'buddy phone'); await shot(page, 'buddy-320');
});
test('Pilot Buddy respects a device set to reduced motion @public', async ({ page }) => { await page.emulateMedia({ reducedMotion: 'reduce' }); await page.goto('/demo'); const b = page.getByRole('button', { name: 'Talk to Pilot Buddy' }); await expect(b).toHaveAttribute('data-renderer', 'svg'); await ask(page, 'dark mode'); await rings(page, 'theme-toggle'); });
/** Records what would be spoken. Test browsers have no installed voices. */
const fakeVoice = (p: Page, local = true) => p.addInitScript((localService) => {
  const w = window as any; w.__said = []; w.SpeechSynthesisUtterance = class { constructor(public text: string) {} }; let t: any, cur: any;
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { getVoices: () => [{ name: 'Test Aria', lang: 'en-US', localService }], speak: (u: any) => { cur = u; w.__said.push(u.text); setTimeout(() => u.onstart?.()); t = setTimeout(() => u.onend?.(), 1200); }, cancel: () => { clearTimeout(t); cur?.onend?.(); cur = null; } } });
}, local);
const said = (p: Page) => p.evaluate(() => (window as any).__said as string[]), at = async (p: Page) => (await p.locator('.buddy-launch').boundingBox())!;
const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
test('Pilot Buddy flies to the control, points, speaks and returns @public', async ({ page }) => {
  await fakeVoice(page); await page.goto('/'); await open(page); const home = await at(page); expect(await said(page)).toEqual([]);
  await ask(page, 'where is dark mode?'); const l = page.locator('.buddy-launch'); await page.waitForTimeout(900); await shot(page, 'fly-1'); await expect(l).toHaveAttribute('data-arrived', 'true'); await expect(page.getByText('Here it is!')).toBeVisible(); await page.waitForTimeout(500); await shot(page, 'fly-2');
  const there = await at(page), button = (await page.locator('#theme-toggle').boundingBox())!; expect(Math.hypot(there.x - home.x, there.y - home.y)).toBeGreaterThan(300); expect(Math.hypot(there.x + there.width / 2 - button.x - button.width / 2, there.y + there.height / 2 - button.y - button.height / 2)).toBeLessThan(170); expect(overlap(there, button)).toBeLessThan(button.width * button.height * 0.15);
  expect(overlap(there, (await page.getByRole('link', { name: 'Sign in' }).boundingBox())!)).toBe(0);
  await page.locator('#theme-toggle').click(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark'); await expect.poll(() => said(page)).toEqual(['It’s the sun or moon button up here.']); await shot(page, 'fly-3');
  await expect(ring(page)).toHaveCount(0, { timeout: 16_000 }); await expect.poll(async () => { const b = await at(page); return Math.round(Math.hypot(b.x - home.x, b.y - home.y)); }).toBeLessThan(2); await expect(l).not.toHaveAttribute('data-away');
  await page.getByRole('button', { name: 'Mute voice' }).click(); await ask(page, 'hello'); await expect(page.getByRole('log')).toContainText(/What are we working on|Need a hand/); await page.waitForTimeout(300); expect(await said(page)).toHaveLength(1); await axe(page, 'voice muted');
});
test('Pilot Buddy covers no control on laptop sized windows @public', async ({ page }) => {
  for (const [width, height] of [[1280, 720], [1366, 650], [1024, 768]] as const) {
    await page.setViewportSize({ width, height }); await page.goto('/'); await ask(page, 'where is dark mode?'); await expect(page.locator('.buddy-launch')).toHaveAttribute('data-arrived', 'true'); await page.waitForTimeout(900); const there = await at(page);
    for (const c of [page.locator('#theme-toggle'), page.getByRole('link', { name: 'Sign in' }), page.getByRole('button', { name: 'Mute voice' })]) if (await c.isVisible()) expect(overlap(there, (await c.boundingBox())!), `${width} ${await c.getAttribute('aria-label')}`).toBeLessThan(60);
  }
});
test('Pilot Buddy never uses an online voice, and flies on a phone @public', async ({ page }) => {
  await fakeVoice(page, false); await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/demo'); await ask(page, 'where is dark mode?'); await expect(page.locator('.buddy-launch')).toHaveAttribute('data-arrived', 'true'); await page.waitForTimeout(400); await shot(page, 'fly-phone'); const b = await at(page); expect(b.y).toBeLessThan(260); expect(b.x + b.width).toBeLessThanOrEqual(390); expect(await said(page)).toEqual([]); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
