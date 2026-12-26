import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { match, near } from '../src/buddy/match';
import { FACTS, PAGES, pageFor, topic, TOPICS, TOUR } from '../src/buddy/registry';
const src = fileURLToPath(new URL('../src', import.meta.url)), walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? (f === 'buddy' ? [] : walk(p)) : /\.tsx$/.test(f) ? [p] : []; }), ui = walk(src).map((f) => readFileSync(f, 'utf8')).join('\n');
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
  it.each([['Tour Ops Pilot', 'tour'], ['How this page works', 'page'], ['Find a feature', 'find'], ['hello', 'greet'], ['thank you!', 'thanks'], ['is everything ok?', 'health'], ['are you an AI?', 'who'], ['why is my service unknown', 'fact'], ['how often do you check', 'fact'], ['can I use a custom domain', 'fact'], ['write me a poem about cheese', 'unknown'], ['', 'unknown'], ['???', 'unknown']])('%s → %s', (q, kind) => expect(match(q).kind).toBe(kind));
  it('forgives one mistake but not different words', () => { expect(near('incidnet', 'incident')).toBe(true); expect(near('setting', 'settings')).toBe(true); expect(near('baord', 'board')).toBe(true); expect(near('alert', 'about')).toBe(false); expect(near('map', 'mat')).toBe(false); });
  it('stays quick on long input', () => { const t = performance.now(); match('where '.repeat(400)); expect(performance.now() - t).toBeLessThan(500); });
});
