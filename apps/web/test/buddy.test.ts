import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { match, near } from '../src/buddy/match';
import { over, place } from '../src/buddy/place';
import { choose, spoken } from '../src/buddy/voice';
import { FACTS, PAGES, pageFor, topic, TOPICS, TOUR } from '../src/buddy/registry';
const src = fileURLToPath(new URL('../src', import.meta.url)), walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? (f === 'buddy' ? [] : walk(p)) : /\.tsx$/.test(f) ? [p] : []; }), ui = walk(src).map((f) => readFileSync(f, 'utf8')).join('\n');
describe('Pilot Buddy placement and voice', () => {
  const me = { w: 92, h: 104 }, win = { w: 1440, h: 900 };
  it('hovers beside a control, inside the window and off the control', () => { for (const t of [{ x: 1300, y: 20, w: 44, h: 44 }, { x: 10, y: 10, w: 44, h: 44 }, { x: 600, y: 400, w: 300, h: 60 }, { x: 1380, y: 850, w: 50, h: 40 }, { x: 260, y: 100, w: 900, h: 700 }]) { const p = place(t, me, win, null); expect(over(p, t)).toBe(0); expect(p.x >= 0 && p.y >= 0 && p.x + p.w <= win.w && p.y + p.h <= win.h).toBe(true); } });
  it('keeps off an open chat and stays on a phone screen', () => { const chat = { x: 1056, y: 280, w: 368, h: 500 }; expect(over(place({ x: 700, y: 400, w: 340, h: 200 }, me, win, chat), chat)).toBe(0); const p = place({ x: 16, y: 80, w: 358, h: 730 }, { w: 64, h: 72 }, { w: 390, h: 844 }, null); expect(p.x + p.w).toBeLessThanOrEqual(390); expect(p.y + p.h).toBeLessThanOrEqual(844); });
  it('uses only English voices that run on the device', () => { const v = (name: string, lang: string, localService: boolean) => ({ name, lang, localService }); expect(choose([v('Google US English', 'en-US', false)], 'en-US')).toBeNull(); expect(choose([v('Hans', 'de-DE', true), v('Google', 'en-IN', false), v('Microsoft David', 'en-US', true), v('Microsoft Heera', 'en-IN', true)], 'en-IN')?.name).toBe('Microsoft Heera'); expect(spoken('Open “OpsPilot”  now')).toBe('Open Ops Pilot now'); });
});
describe('Pilot Buddy registry', () => {
  it('points only at element IDs and routes that exist in the UI', () => {
    for (const t of TOPICS) for (const id of [t.target, t.open]) if (id) expect([t.id, id, ui.includes(`id="${id}"`) || (/^integration-(read|retry)$/.test(id) && ui.includes('id={`integration-${acc}`}'))]).toEqual([t.id, id, true]);
    const paths = [...ui.matchAll(/path: '([^']+)'/g)].map((m) => m[1]!); for (const t of TOPICS) if (t.route && t.route !== '/app') expect([t.id, paths.some((p) => { const full = p.startsWith('/') ? p : `/app/${p}`; return new RegExp(`^${full.replace(/:\w+/g, '[^/]+')}$`).test(t.route.replace(':id', 'x')); })]).toEqual([t.id, true]);
  });
  it('has valid references and unique IDs', () => { expect(new Set(TOPICS.map((t) => t.id)).size).toBe(TOPICS.length); for (const id of [...TOUR.in, ...TOUR.out, ...PAGES.flatMap((p) => p.topics), ...FACTS.flatMap((f) => (f.see ? [f.see] : []))]) expect(topic(id), id).toBeTruthy(); for (const t of TOPICS) if (t.route.includes(':id')) expect(t.needs, t.id).toBeTruthy(); });
  it('knows each page', () => { expect(pageFor('/app').name).toBe('Overview'); expect(pageFor('/app/monitors/new').name).toBe('Add a monitor'); expect(pageFor('/app/monitors/abc').name).toBe('Monitor details'); expect(pageFor('/nope').name).toBe('This page'); });
});
describe('Pilot Buddy matching', () => {
  it.each([['Where do I find dark mode?', 'go', 'theme'], ['Take me to incidents', 'go', 'incidents'], ['how do I open settings', 'go', 'settings'], ['Where do I add a monitor?', 'go', 'add-monitor'], ['how do I pause monitoring?', 'how', 'pause-monitor'], ['delete monitor', 'go', 'delete-monitor'], ['where can i export my data', 'go', 'export'], ['how does the health score work', 'how', 'score'], ['take me to telegram', 'go', 'telegram'], ['set up discord webhook', 'go', 'discord'], ['how do i get alerts', 'how', 'channels'], ['schedule maintainance', 'go', 'maintenance'], ['where is the evidnce', 'go', 'evidence'], ['write a runbook', 'go', 'add-runbook'], ['how do I verify my site', 'how', 'verify'], ['open the service map', 'go', 'map'], ['download the postmortem', 'go', 'report'], ['analyze an error log', 'go', 'logs'], ['how do I delete my account', 'how', 'delete-account'], ['log out', 'go', 'sign-out'], ['how much does it cost', 'how', 'limits'], ['connect my github repo', 'go', 'github'], ['publish my status page', 'go', 'status-page']])('%s', (q, kind, id) => { const m = match(q); expect([m.kind, 'topic' in m ? m.topic.id : null]).toEqual([kind, id]); });
  it.each([['Tour Ops Pilot', 'tour'], ['How this page works', 'page'], ['Find a feature', 'find'], ['hello', 'greet'], ['thank you!', 'thanks'], ['is everything ok?', 'health'], ['are you an AI?', 'who'], ['why is my service unknown', 'fact'], ['can you speak?', 'fact'], ['how often do you check', 'fact'], ['can I use a custom domain', 'fact'], ['write me a poem about cheese', 'unknown'], ['', 'unknown'], ['???', 'unknown']])('%s → %s', (q, kind) => expect(match(q).kind).toBe(kind));
  it('forgives one mistake but not different words', () => { expect(near('incidnet', 'incident')).toBe(true); expect(near('setting', 'settings')).toBe(true); expect(near('baord', 'board')).toBe(true); expect(near('alert', 'about')).toBe(false); expect(near('map', 'mat')).toBe(false); });
  it('stays quick on long input', () => { const t = performance.now(); match('where '.repeat(400)); expect(performance.now() - t).toBeLessThan(500); });
});
