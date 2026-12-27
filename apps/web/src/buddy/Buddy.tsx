import type { Incident, Monitor, Overview, PipelineRun } from '@opspilot/contracts';
import { buttonClass } from '@opspilot/ui';
import { Bell, BellOff, Send, Volume2, VolumeX, X } from 'lucide-react';
import { Component, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { call, keyOf, queryClient } from '../lib/api';
import { getToken, setPrefs, temp, useMedia, usePrefs, useReducedMotion, useToken } from '../lib/store';
import { canRender3d } from '../scenes/project';
import { calm, clearRing, focusOn, frame, spotlight, useRing, waitFor } from './guide';
import { match } from './match';
import { aim, cue, getMood, moodFor, useMood } from './mood';
import { place, type Box, type Side } from './place';
import { pageFor, topic, TOUR, type Topic } from './registry';
import { hush, speak, useTalking } from './voice';

const Character = lazy(() => import('./Character'));
type Chip = { label: string; run: () => void };
type Line = { id: number; from: 'me' | 'buddy'; text: string; chips?: Chip[] };
const pick = (a: string[]) => a[Math.floor(Math.random() * a.length)]!, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LEAD = ['Right this way!', 'Found it!', 'Here we are.', 'Follow me!'];
const active = (i: Incident) => i.lifecycle !== 'resolved';

/** Flat version for devices without WebGL. It keeps the same moods through CSS. */
const Flat = () => { const m = useMood(), talk = useTalking(); return <svg aria-hidden="true" viewBox="0 0 100 110" className="buddy-flat size-full" data-mood={m} data-talk={talk || undefined} data-left={(m === 'point' && aim.x < 0) || undefined}><ellipse cx="50" cy="103" rx="24" ry="4" fill="#0d1a14" opacity=".16" /><g className="buddy-body"><ellipse cx="50" cy="82" rx="19" ry="17" fill="#a5e6c3" /><rect x="26" y="72" width="9" height="20" rx="4.5" fill="#f3ecdc" stroke="#cfc6b2" /><g className="buddy-arm"><rect x="65" y="72" width="9" height="20" rx="4.5" fill="#f3ecdc" stroke="#cfc6b2" /></g><g className="buddy-head"><path d="M50 24v-8M38 14h24" stroke="#4f9b7b" strokeWidth="3" strokeLinecap="round" /><rect x="18" y="38" width="9" height="16" rx="4" fill="#a5e6c3" /><rect x="73" y="38" width="9" height="16" rx="4" fill="#a5e6c3" /><rect x="23" y="23" width="54" height="46" rx="19" fill="#f3ecdc" stroke="#cfc6b2" /><rect x="30" y="32" width="40" height="28" rx="12" fill="#17362b" /><g fill="#d6ffe8"><ellipse cx="42" cy="44" rx="3.4" ry="5" /><ellipse cx="58" cy="44" rx="3.4" ry="5" /></g><path className="buddy-mouth" d="M46 53q4 3.5 8 0" fill="none" stroke="#d6ffe8" strokeWidth="1.8" strokeLinecap="round" /></g></g></svg>; };
/** Buddy is a convenience. If anything in here breaks, the page carries on without it. */
class Guard extends Component<{ children: ReactNode; fallback: ReactNode }, { bad: boolean }> { override state = { bad: false }; static getDerivedStateFromError() { return { bad: true }; } override render() { return this.state.bad ? this.props.fallback : this.props.children; } }

function Ring() {
  const target = useRing(), el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!target) return; let raf = 0; const t = target, go = () => { const n = el.current; if (n) { if (!t.isConnected) return clearRing(); const r = t.getBoundingClientRect(); n.style.transform = `translate(${r.left - 6}px, ${r.top - 6}px)`; n.style.width = `${r.width + 12}px`; n.style.height = `${r.height + 12}px`; } raf = requestAnimationFrame(go); }; go(); return () => cancelAnimationFrame(raf);
  }, [target]);
  return target ? <div ref={el} aria-hidden="true" data-testid="buddy-ring" className="buddy-ring no-print" /> : null;
}

/** Flies Buddy from his corner to the ringed control, keeps him beside it, and brings him home afterwards. */
function useFlight(launcher: { current: HTMLElement | null }, panel: { current: HTMLElement | null }) {
  const target = useRing(), [away, setAway] = useState(false), pos = useRef({ x: 0, y: 0, vx: 0, vy: 0 });
  useLayoutEffect(() => {
    const el = launcher.current; if (!el || (!target && !pos.current.x && !pos.current.y)) return; let raf = 0, last = performance.now(), side: Side | undefined, here = false, around: Box[] = [], looked = 0; const p = pos.current, still = calm();
    if (target) setAway(true);
    const step = () => {
      const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now; el.style.transform = ''; const home = el.getBoundingClientRect(); let gx = 0, gy = 0;
      if (target?.isConnected) {
        const r = target.getBoundingClientRect();
        // Other controls around the target stay clickable. Looking twice a second is enough.
        if (now - looked > 500) { looked = now; around = [...document.querySelectorAll('a[href], button, input, select, textarea')].filter((x) => !target.contains(x) && !x.contains(target) && !x.closest('.buddy-launch')).map((x) => x.getBoundingClientRect()).filter((x) => x.width > 0 && x.left < r.right + 220 && x.right > r.left - 220 && x.top < r.bottom + 220 && x.bottom > r.top - 220).slice(0, 30).map((x) => ({ x: x.left, y: x.top, w: x.width, h: x.height })); }
        const b = document.getElementById('buddy-panel')?.getBoundingClientRect() ?? panel.current?.querySelector('.buddy-note')?.getBoundingClientRect(), spot = place({ x: r.left, y: r.top, w: r.width, h: r.height }, { w: home.width, h: home.height }, { w: document.documentElement.clientWidth, h: innerHeight }, b ? { x: b.left, y: b.top, w: b.width, h: b.height } : null, side, around);
        side = spot.side; gx = spot.x - home.left; gy = spot.y - home.top;
        const cx = Math.max(r.left, Math.min(r.right, home.left + p.x + home.width / 2)), wide = side === 'left' || side === 'right'; aim.x = (wide ? (r.left + r.right) / 2 : cx) - (home.left + p.x + home.width / 2); aim.y = (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2 - (home.top + p.y + home.height / 2);
      }
      if (still || document.hidden) { p.x = gx; p.y = gy; p.vx = p.vy = 0; }
      else { const k = 46, c = 11.5; p.vx += ((gx - p.x) * k - p.vx * c) * dt; p.vy += ((gy - p.y) * k - p.vy * c) * dt; p.x += p.vx * dt; p.y += p.vy * dt; }
      const far = Math.hypot(gx - p.x, gy - p.y), near = far < 10; if (target && near && !here) { here = true; el.dataset.arrived = 'true'; cue('point'); }
      if (!target && far < 1 && Math.hypot(p.vx, p.vy) < 12) { p.x = p.y = p.vx = p.vy = 0; setAway(false); return; }
      el.style.transform = `translate(${p.x}px, ${p.y}px) rotate(${still ? 0 : Math.max(-20, Math.min(20, p.vx * 0.022))}deg)`; el.dataset.low = String(side === 'below' || home.top + p.y < 56); raf = requestAnimationFrame(step);
    };
    if (!target) { delete el.dataset.arrived; if (getMood() === 'point') cue('idle'); } step(); return () => { cancelAnimationFrame(raf); delete el.dataset.arrived; };
  }, [target, launcher, panel]);
  return away;
}

export default function Buddy() {
  const loc = useLocation(), go = useNavigate(), token = useToken(), prefs = usePrefs(), reduced = useReducedMotion(), phone = useMedia('(max-width: 639px)');
  const [open, setOpen] = useState(false), [lines, setLines] = useState<Line[]>([]), [text, setText] = useState(''), [busy, setBusy] = useState(false), [note, setNote] = useState<{ text: string; chips: Chip[]; keep: boolean } | null>(null), [gl, setGl] = useState(() => !reduced && canRender3d()), [typing, setTyping] = useState(false);
  const n = useRef(0), job = useRef(0), path = useRef(loc.pathname), openRef = useRef(open), box = useRef<HTMLElement>(null), input = useRef<HTMLInputElement>(null), launcher = useRef<HTMLButtonElement>(null), log = useRef<HTMLDivElement>(null);
  path.current = loc.pathname; openRef.current = open;
  const small = prefs.buddy === 'small', lost = useCallback(() => setGl(false), []), away = useFlight(launcher, box), voice = useRef(prefs.voice); voice.current = prefs.voice;

  const say = (t: string, chips: Chip[] = []) => { if (voice.current) void speak(t); setLines((l) => [...l.slice(-40), { id: ++n.current, from: 'buddy', text: t, chips }]); if (!openRef.current) setNote({ text: t, chips, keep: true }); };
  const close = (refocus = true) => { if (refocus) hush(); openRef.current = false; setOpen(false); if (refocus) requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true })); };
  const show = () => { openRef.current = true; setOpen(true); setNote(null); cue('wave'); requestAnimationFrame(() => input.current?.focus({ preventScroll: true })); };
  const chip = (t: Topic): Chip => ({ label: t.title, run: () => void act(t) });
  const starters = (): Chip[] => [{ label: 'Tour OpsPilot', run: () => tour(0) }, { label: 'Find a feature', run: find }, { label: 'How this page works', run: page }];

  /** Existing read endpoints only, through the app's own cache. */
  const services = () => queryClient.fetchQuery({ queryKey: keyOf('GET /monitors', { query: {} }), queryFn: async () => (await call('GET /monitors', { query: {} })).data as Monitor[], staleTime: 15_000 });
  const incidents = () => queryClient.fetchQuery({ queryKey: keyOf('GET /incidents', { query: {} }), queryFn: async () => (await call('GET /incidents', { query: {} })).data as Incident[], staleTime: 15_000 });

  const failedRuns = () => queryClient.fetchQuery({ queryKey: keyOf('GET /pipeline-runs', { query: { state: 'failed' } }), queryFn: async () => (await call('GET /pipeline-runs', { query: { state: 'failed' } })).data as PipelineRun[], staleTime: 15_000 });

  /** Takes the person to a topic. Returns false when it could not be shown. */
  async function act(t: Topic, opts: { id?: string; text?: string; chips?: Chip[] } = {}): Promise<boolean> {
    const mine = ++job.current, stale = () => mine !== job.current; clearRing(); hush(); setNote(null);
    if (t.id === 'sign-in' && getToken()) { say('You’re already signed in. Shall I take you to your workspace?', [chip(topic('home')!)]); return false; }
    if (t.signedIn && !getToken()) { const to = t.route.includes(':id') ? '/app' : t.route; go(`/login?${new URLSearchParams({ returnTo: to })}`); say(`“${t.title}” is in your private workspace. Sign in here first and ${to === t.route ? 'you’ll land right on that page' : 'ask me again from there'}.`); return false; }
    cue('think'); setBusy(true); let to = t.route;
    try {
      if (t.needs) {
        const here = new RegExp(`^/app/${t.needs === 'run' ? 'pipeline' : t.needs}s/(?!new)([^/]+)`).exec(path.current)?.[1]; let id = opts.id ?? here;
        if (!id) {
          const list = t.needs === 'run' ? (await failedRuns()).map((x) => ({ id: x.id, name: `${x.name}${x.branch ? ` on ${x.branch}` : ''}, run ${x.externalId}` })) : t.needs === 'monitor' ? (await services()).map((m) => ({ id: m.id, name: m.name })) : (await incidents()).filter((i) => (t.id === 'acknowledge' ? i.lifecycle === 'open' : t.id === 'save-fix' ? !active(i) : true)).map((i) => ({ id: i.id, name: `${i.service}: ${i.lifecycle}` })); if (stale()) return false;
          if (!list.length) { cue('nod'); if (t.needs === 'run') say('That lives on a failed run’s page, and no failed run is recorded.', [chip(topic('pipelines')!)]); else if (t.needs === 'monitor') say('That lives on a monitor’s page, and you don’t have one yet. Shall we add your first?', [chip(topic('add-monitor')!)]); else say(t.id === 'acknowledge' ? 'No incident is waiting to be acknowledged.' : t.id === 'save-fix' ? 'You can save a fix after an incident is resolved. There isn’t a resolved one yet.' : 'That lives on an incident’s page, and there are no incidents yet.'); return false; }
          if (list.length > 1) { cue('nod'); say(t.needs === 'run' ? 'Which failed run do you mean?' : t.needs === 'monitor' ? 'Which service do you mean?' : 'Which incident do you mean?', list.slice(0, 4).map((x) => ({ label: x.name, run: () => void act(t, { ...opts, id: x.id }) }))); return false; }
          id = list[0]!.id;
        }
        to = to.replace(':id', id);
      }
      if (to && to !== path.current) { await go(to); await frame(); await frame(); }
      let el: HTMLElement | null = null;
      if (t.open) { const b = await waitFor(t.open, 5000, () => !stale()); if (b && !stale()) { if (openRef.current) close(false); focusOn(b); b.click(); } else if (!stale()) { cue('nod'); say(t.absent ?? 'I opened the page, but that button isn’t showing right now.'); return false; } }
      else if (t.target) { el = await waitFor(t.target, t.absent ? 2500 : 5000, () => !stale()); if (stale()) return false; if (!el) { cue('nod'); say(t.absent ?? `I opened ${t.title}, but that part isn’t showing right now. It may still be loading, or it may not apply here.`); return false; } spotlight(el); }
      if (stale()) return false;
      if (el && openRef.current) { await sleep(calm() ? 60 : 480); if (stale()) return false; const a = el.getBoundingClientRect(), b = box.current?.getBoundingClientRect(); if (b && a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom && (phone || a.left > b.left - 200)) close(false); }
      if (el && !openRef.current) focusOn(el); else if (openRef.current) input.current?.focus({ preventScroll: true });
      if (!el) cue('nod'); say(opts.text ?? `${/^(Right|Here|It)/.test(t.go) ? '' : pick(LEAD) + ' '}${t.go}`, opts.chips ?? []); return true;
    } catch { if (!stale()) { cue('worry'); say('I couldn’t load that just now. Your data is unchanged. Please try again in a moment.'); } return false; } finally { if (!stale()) { setBusy(false); if (getMood() === 'think') cue('idle'); } }
  }
  function tour(i: number) {
    const ids = getToken() ? TOUR.in : TOUR.out, t = topic(ids[i] ?? ''); if (!t) { cue('cheer'); say('That’s the tour! Ask me any time you can’t find something.', [{ label: 'Find a feature', run: find }]); return; }
    const last = i === ids.length - 1; void act(t, { text: `Stop ${i + 1} of ${ids.length}: ${t.title}. ${t.how}`, chips: [{ label: last ? 'Finish' : 'Next stop', run: () => tour(i + 1) }, ...(last ? [] : [{ label: 'End tour', run: () => { clearRing(); say('No problem. I’m here if you need me.'); } }])] });
  }
  function find() { say('Tell me what you’re after, like “dark mode” or “where do I add a runbook?”. These are popular:', (getToken() ? ['pipelines', 'connector', 'copilot', 'theme'] : ['logs', 'demo', 'sign-in', 'theme']).map((x) => chip(topic(x)!))); }
  function page() { const p = pageFor(path.current); say(`${p.name}: ${p.text} Tip: ${p.tip}`, p.topics.map((x) => chip(topic(x)!))); }
  async function health(stale: () => boolean) {
    if (!getToken()) return say('I can only see your services once you’re signed in.', [chip(topic('sign-in')!)]);
    const o = await queryClient.fetchQuery({ queryKey: keyOf('GET /overview', {}), queryFn: async () => (await call('GET /overview', {})).data as Overview, staleTime: 15_000 }), bad = o.incidents.filter(active), total = o.monitors.length; if (stale()) return;
    if (!total) return say('You aren’t monitoring anything yet, so I have nothing to report.', [chip(topic('add-monitor')!)]);
    if (bad.length) { cue('worry'); return say(`${bad.length === 1 ? 'One incident is' : `${bad.length} incidents are`} active. The latest is on ${bad[0]!.service}. Shall we look at it?`, [{ label: 'Open the incident', run: () => void act(topic('diagnosis')!, { id: bad[0]!.id }) }]); }
    if (o.scheduler.stale) return say('No incident is open, but recent checks are missing, so I can’t promise that everything is fine.');
    if (o.counts.healthy === total) { cue('cheer'); return say(total === 1 ? 'All clear! Your service passed its latest check.' : `All clear! All ${total} services passed their latest check.`); }
    say(`No incident is open. ${o.counts.healthy} of ${total} services are healthy, and the rest are slow, paused or waiting for a check.`, [chip(topic('monitors')!)]);
  }
  async function ask(raw: string) {
    const q = raw.trim(); if (!q) return; const mine = ++job.current; clearRing(); hush(); setText(''); setLines((l) => [...l, { id: ++n.current, from: 'me', text: q.slice(0, 200) }]); setBusy(true); cue('think'); if (!calm()) await sleep(420); if (mine !== job.current) return; setBusy(false); const m = match(q); if (m.kind !== 'go') cue('nod');
    switch (m.kind) {
      case 'go': return void act(m.topic);
      case 'how': return say(m.topic.how, [{ label: 'Take me there', run: () => void act(m.topic) }, ...m.also.slice(0, 2).map(chip)]);
      case 'fact': { const s = m.see ? topic(m.see) : undefined; return say(m.text, s ? [{ label: `Show ${s.title.toLowerCase()}`, run: () => void act(s) }] : []); }
      case 'choose': return say('I know a few places like that. Which one?', m.topics.map(chip));
      case 'tour': return tour(0); case 'page': return page(); case 'find': return find();
      case 'health': try { await health(() => mine !== job.current); } catch { if (mine !== job.current) return; cue('worry'); say('I couldn’t reach your services just now, so I can’t say. Please try again in a moment.'); } return;
      case 'greet': cue('wave'); return say(pick(['Hello! What are we working on?', 'Hi there! Need a hand finding something?']), starters());
      case 'thanks': cue('cheer'); return say(pick(['Any time!', 'Happy to help!', 'That’s what copilots are for.']));
      case 'bye': cue('wave'); return say('See you soon. I’ll be right here.');
      case 'who': cue('wave'); return say('I’m Pilot Buddy, a guide built into OpsPilot. I’m not a person or an AI model. I match your words to what I know about this app, all in your browser.', starters());
      default: return say('I don’t know that one. I can explain OpsPilot’s features and take you to them. Try a shorter phrase, such as “alerts” or “status page”.', starters());
    }
  }

  // Reactions to real activity: each result comes from an actual request.
  useEffect(() => queryClient.getMutationCache().subscribe((e) => { if (e.type !== 'updated' || (e.action.type !== 'success' && e.action.type !== 'error')) return; const m = moodFor(e.mutation.options.mutationKey?.[0] as string | undefined, e.action.type === 'success'); if (m) cue(m); }), []);
  const seen = useRef(new Set<string>()); useEffect(() => queryClient.getQueryCache().subscribe((e) => {
    if (e.type !== 'updated' || e.action.type !== 'success' || e.query.queryKey[0] !== 'GET /overview') return; const list = (e.query.state.data as Overview | undefined)?.incidents ?? [], fresh = list.find((i) => active(i) && !seen.current.has(i.id)); list.filter(active).forEach((i) => seen.current.add(i.id));
    const fixed = list.find((i) => !active(i) && seen.current.delete(i.id)); if (fixed) { cue('cheer'); nudge.current(`${fixed.service} has recovered. Nicely done!`, [{ label: 'Save the fix', run: () => void act(topic('save-fix')!, { id: fixed.id }) }]); } else if (fresh) { cue('worry'); nudge.current(`${fresh.service} has an active incident. I can take you to it.`, [{ label: 'Show me', run: () => void act(topic('diagnosis')!, { id: fresh.id }) }]); }
  }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const first = useRef(true); useEffect(() => { if (first.current) { first.current = false; return; } setNote((x) => (x?.keep ? x : null)); cue('nod'); }, [loc.pathname]);
  // A sign-out clears what was typed here.
  useEffect(() => { if (!token) { hush(); setLines([]); setNote(null); seen.current.clear(); } }, [token]);

  // Check-ins: rare, brief, and never over typing, a dialog or an open chat.
  const lastNudge = useRef(0), nudge = useRef<(t: string, c?: Chip[]) => void>(() => {});
  nudge.current = (t, chips = []) => { if (prefs.buddy !== 'on' || openRef.current || typing || document.hidden || document.querySelector('[role=dialog]')) return; lastNudge.current = Date.now(); setNote((x) => (x?.keep ? x : { text: t, chips, keep: false })); };
  useEffect(() => {
    if (prefs.buddy !== 'on') return; const hello = !temp.get('opspilot-buddy-hello');
    const t = setTimeout(() => {
      if (hello) { temp.set('opspilot-buddy-hello', '1'); cue('wave'); nudge.current(token ? 'Welcome aboard! Need a hand finding something? Just ask me.' : 'Hi, I’m Pilot Buddy. Need a hand finding something? Just ask me.', [{ label: 'Tour OpsPilot', run: () => tour(0) }]); return; }
      const p = pageFor(loc.pathname), k = `opspilot-buddy-tip-${p.name}`; if (phone || temp.get(k) || Date.now() - lastNudge.current < 90_000) return; temp.set(k, '1');
      const o = queryClient.getQueryData(keyOf('GET /overview', {})) as Overview | undefined, clear = p.name === 'Overview' && o && o.monitors.length > 0 && o.counts.healthy === o.monitors.length && !o.scheduler.stale && !o.incidents.some(active); if (clear) cue('nod'); nudge.current(clear ? 'All clear! Every service passed its latest check.' : `Tip: ${p.tip}`);
    }, hello ? 3500 : 12_000); return () => clearTimeout(t);
  }, [loc.pathname, token, prefs.buddy, phone]); // eslint-disable-line react-hooks/exhaustive-deps
  const [hold, setHold] = useState(false); useEffect(() => { if (!note || hold) return; const t = setTimeout(() => setNote(null), note.keep ? 20_000 : 11_000); return () => clearTimeout(t); }, [note, hold]);
  // On phones Buddy steps aside while a form field has focus.
  useEffect(() => { const f = () => { const a = document.activeElement; setTyping(!!a && a.matches('input:not([type=checkbox]):not([type=radio]),textarea,select') && !box.current?.contains(a)); }, g = () => setTimeout(f, 0); addEventListener('focusin', f); addEventListener('focusout', g); return () => { removeEventListener('focusin', f); removeEventListener('focusout', g); }; }, []);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [lines, busy, open]);

  const chips = (c: Chip[]) => c.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{c.map((x) => <button key={x.label} type="button" onClick={x.run} className="min-h-9 rounded-full border border-control bg-paper px-3 py-1 text-left text-sm font-semibold text-accent hover:bg-muted-bg">{x.label}</button>)}</div>;
  const latest = lines.at(-1)?.id;
  return <><Ring /><aside aria-label="Pilot Buddy" ref={box} hidden={phone && typing && !open} className="buddy no-print" data-small={small || undefined} data-nav={loc.pathname.startsWith('/app') || undefined} onKeyDown={(e) => { if (e.key === 'Escape') { if (open) close(); else { hush(); clearRing(); setNote(null); } } }}>
    {open && <section id="buddy-panel" aria-label="Chat with Pilot Buddy" className="buddy-panel">
      <header className="flex items-center justify-between gap-2 border-b border-divider py-2 pr-2 pl-4"><div><h2 className="text-base font-semibold">Pilot Buddy</h2><p className="text-xs text-ink-2">Your built-in guide to OpsPilot</p></div><div className="flex">
        <button type="button" className={buttonClass('quiet', 'px-3')} aria-pressed={!prefs.voice} aria-label="Mute voice" title={prefs.voice ? 'Mute voice' : 'Turn voice on'} onClick={() => { hush(); setPrefs({ voice: !prefs.voice }); }}>{prefs.voice ? <Volume2 aria-hidden size={18} /> : <VolumeX aria-hidden size={18} />}</button><button type="button" className={buttonClass('quiet', 'px-3')} aria-pressed={prefs.buddy === 'quiet'} aria-label="Mute check-ins" title={prefs.buddy === 'quiet' ? 'Turn check-ins on' : 'Mute check-ins'} onClick={() => setPrefs({ buddy: prefs.buddy === 'quiet' ? 'on' : 'quiet' })}>{prefs.buddy === 'quiet' ? <BellOff aria-hidden size={18} /> : <Bell aria-hidden size={18} />}</button><button type="button" className={buttonClass('quiet', 'px-3')} aria-label="Close Pilot Buddy" onClick={() => close()}><X aria-hidden size={18} /></button></div></header>
      <div ref={log} role="log" aria-label="Conversation" tabIndex={0} className="grid min-h-0 grow content-start gap-3 overflow-y-auto p-4">
        <div className="buddy-line"><p>Hi! Ask me how something works, or tell me where you want to go.</p>{lines.length === 0 && chips(starters())}</div>
        {lines.map((l) => <div key={l.id} className={l.from === 'me' ? 'buddy-line buddy-mine' : 'buddy-line'}><p><span className="sr-only">{l.from === 'me' ? 'You: ' : 'Buddy: '}</span>{l.text}</p>{l.id === latest && chips(l.chips ?? [])}</div>)}
        {busy && <p className="buddy-line w-fit"><span className="buddy-dots" aria-hidden="true"><i /><i /><i /></span><span className="sr-only">Thinking</span></p>}
      </div>
      <form className="flex gap-2 border-t border-divider p-3" onSubmit={(e) => { e.preventDefault(); void ask(text); }}><input ref={input} value={text} maxLength={200} onChange={(e) => setText(e.target.value)} aria-label="Ask Pilot Buddy" placeholder="Where do I find…" autoComplete="off" className="min-h-11 min-w-0 grow rounded-control border border-control bg-paper px-3 text-ink placeholder:text-ink-2" /><button type="submit" className={buttonClass('primary', 'px-3')} aria-label="Send"><Send aria-hidden size={18} /></button></form>
    </section>}
    {!open && note && <div className="buddy-note" role={note.keep ? 'status' : undefined} onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}><p className="pr-8">{note.text}</p>{chips(note.chips)}<button type="button" className="absolute top-1 right-1 inline-flex size-9 items-center justify-center rounded-control text-ink-2 hover:bg-muted-bg" aria-label="Dismiss message" onClick={() => { hush(); setHold(false); setNote(null); launcher.current?.focus({ preventScroll: true }); }}><X aria-hidden size={16} /></button></div>}
    <button ref={launcher} type="button" className="buddy-launch" data-away={away || undefined} aria-label={open ? 'Hide Pilot Buddy' : 'Talk to Pilot Buddy'} aria-expanded={open} {...(open ? { 'aria-controls': 'buddy-panel' } : {})} data-renderer={gl && !small && !reduced ? 'webgl' : 'svg'} onClick={() => (open ? close() : show())}>{gl && !small && !reduced ? <Guard fallback={<Flat />}><Suspense fallback={null}><Character onLost={lost} /></Suspense></Guard> : <Flat />}{away && <span className="buddy-here" aria-hidden="true">Here it is!</span>}</button>
  </aside></>;
}
