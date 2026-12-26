import { Button, Card, StatusBadge, StatusShape, statusColor, statusWord, type UiStatus } from '@opspilot/ui';
import { List, Map as MapIcon, Pause, Play, RotateCcw, ZoomIn } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { canRender3d, nodeAt, placeLabels, project } from '../scenes/project';
import { useReducedMotion } from '../lib/store';
const MapScene = lazy(() => import('../scenes/MapScene'));
export interface MapNode { id: string; name: string; status: UiStatus; dependencies: string[] }
const H = 360, LABEL_W = 128, START = 0.5;
export function ServiceMap({ nodes, onSelect, className = '' }: { nodes: MapNode[]; onSelect: (id: string) => void; className?: string }) {
  const reduced = useReducedMotion(), box = useRef<HTMLDivElement>(null), labels = useRef<(HTMLButtonElement | null)[]>([]), svg = useRef<SVGSVGElement>(null), api = useRef<((t: number) => void) | null>(null), turn = useRef(START);
  const [list, setList] = useState(false), [paused, setPaused] = useState(true), [gl, setGl] = useState(false), [w, setW] = useState(0), [zoom, setZoom] = useState(1), [wheel, setWheel] = useState(false);
  const scale = Math.max(24, Math.min(70, (w - LABEL_W) / 5.2)) * zoom, lost = useCallback(() => { setGl(false); setPaused(true); }, []);
  // Topology only: status polling must not rebuild geometry.
  const sig = nodes.map((n) => `${n.id}:${n.status}:${n.dependencies.join()}`).join('|'), sceneNodes = useMemo(() => nodes.map(({ id, status, dependencies }) => ({ id, status, dependencies })), [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(([e]) => setW(e!.contentRect.width)); ro.observe(el); return () => ro.disconnect(); }, [list]);
  useEffect(() => {
    if (reduced || list || !box.current) { setGl(false); setPaused(true); return; }
    let idle = 0; const ric = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 300)), io = new IntersectionObserver(([e]) => { if (e?.isIntersecting) { io.disconnect(); idle = ric(() => { if (canRender3d()) { setGl(true); setPaused(false); } }); } }); io.observe(box.current);
    return () => { io.disconnect(); (window.cancelIdleCallback ?? clearTimeout)(idle); };
  }, [reduced, list]);
  const draw = useCallback(() => {
    const pts = nodes.map((_, i) => project(nodeAt(i, nodes.length, turn.current), scale)), half = Math.max(0, w / 2 - LABEL_W / 2), placed = placeLabels(pts.map((p) => ({ x: Math.max(-half, Math.min(half, p.x)), y: p.y })), LABEL_W, 46);
    placed.forEach((p, i) => { const el = labels.current[i]; if (el) el.style.transform = `translate(${w / 2 + p.x - LABEL_W / 2}px, ${Math.max(2, Math.min(H - 48, H / 2 + p.y))}px)`; });
    svg.current?.querySelectorAll<SVGElement>('[data-node]').forEach((g, i) => { const p = pts[i]; if (p) g.setAttribute('transform', `translate(${w / 2 + p.x} ${H / 2 + p.y})`); });
    svg.current?.querySelectorAll<SVGLineElement>('line').forEach((l) => { const a = l.dataset.a === 'hub' ? { x: 0, y: 0 } : pts[Number(l.dataset.a)], b = pts[Number(l.dataset.b)]; if (!a || !b) return; const k = l.dataset.a === 'hub' ? 1 : 0.86; l.setAttribute('x1', String(w / 2 + a.x)); l.setAttribute('y1', String(H / 2 + a.y)); l.setAttribute('x2', String(w / 2 + a.x + (b.x - a.x) * k)); l.setAttribute('y2', String(H / 2 + a.y + (b.y - a.y) * k)); });
    api.current?.(turn.current);
  }, [nodes, scale, w]);
  useEffect(draw, [draw, gl]);
  const drawRef = useRef(draw); useEffect(() => { drawRef.current = draw; }, [draw]); const ready = useCallback(() => drawRef.current(), []);
  // During an outage the map holds still.
  const outage = nodes.some((n) => n.status === 'down');
  useEffect(() => {
    if (paused || outage || !gl) return; let last = performance.now(), slow = 0;
    const t = setInterval(() => { const now = performance.now(), dt = now - last; last = now; if (document.hidden) return; slow = dt > 150 ? slow + 1 : 0; if (slow > 20) return lost(); turn.current += Math.min(dt, 100) * 0.00008; draw(); }, 1000 / 30);
    return () => clearInterval(t);
  }, [paused, outage, gl, draw, lost]);
  useEffect(() => { const el = box.current; if (!el || !wheel) return; const f = (e: WheelEvent) => { e.preventDefault(); setZoom((z) => Math.max(0.7, Math.min(1.6, z - Math.sign(e.deltaY) * 0.1))); }; el.addEventListener('wheel', f, { passive: false }); return () => el.removeEventListener('wheel', f); }, [wheel, list]);
  const deps = nodes.some((n) => n.dependencies.some((d) => nodes.some((x) => x.id === d)));
  return <Card className={className} aria-label="Service map">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-semibold">Services</h2><div className="flex flex-wrap gap-1">
      {!list && <><Button tone="quiet" className="px-3" onClick={() => { turn.current = START; setZoom(1); requestAnimationFrame(draw); }}><RotateCcw aria-hidden size={16} />Reset view</Button>{gl && !outage && <Button tone="quiet" className="px-3" aria-pressed={paused} onClick={() => setPaused(!paused)}>{paused ? <Play aria-hidden size={16} /> : <Pause aria-hidden size={16} />}{paused ? 'Resume' : 'Pause'}</Button>}<Button tone="quiet" className="px-3" aria-pressed={wheel} onClick={() => setWheel(!wheel)}><ZoomIn aria-hidden size={16} />{wheel ? 'Stop zoom' : 'Scroll to zoom'}</Button></>}
      <Button tone="quiet" className="px-3" onClick={() => setList(!list)}>{list ? <MapIcon aria-hidden size={16} /> : <List aria-hidden size={16} />}{list ? 'Map view' : 'List view'}</Button></div></div>
    <div className={list ? '' : 'grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]'}>
      {!list && <div ref={box} data-testid="service-map" data-renderer={gl ? 'webgl' : 'svg'} className="relative overflow-hidden rounded-control bg-page" style={{ height: H, touchAction: 'pan-y' }}>
        {gl ? <Suspense fallback={null}><div className="absolute inset-0"><MapScene nodes={sceneNodes} scale={scale} api={api} onLost={lost} onReady={ready} /></div></Suspense>
          : <svg ref={svg} aria-hidden="true" className="absolute inset-0 size-full"><defs><marker id="dep" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 10 5 0 10Z" fill="var(--ink)" /></marker></defs>{nodes.map((n, i) => <line key={n.id} data-a="hub" data-b={i} stroke="var(--control)" />)}{nodes.flatMap((n, i) => n.dependencies.map((d) => nodes.findIndex((x) => x.id === d)).filter((j) => j >= 0).map((j) => <line key={`${n.id}-${j}`} data-a={i} data-b={j} stroke="var(--ink)" strokeWidth="2" strokeDasharray="6 4" markerEnd="url(#dep)" />))}<ellipse cx={w / 2} cy={H / 2} rx="20" ry="13" fill="var(--accent)" />{nodes.map((n) => <g key={n.id} data-node><circle r="15" fill="var(--page)" /><g transform="translate(-11 -11)"><g style={{ color: statusColor(n.status) }}><StatusShape status={n.status} size={22} /></g></g></g>)}</svg>}
        <span className="pointer-events-none absolute left-1/2 text-xs font-semibold" style={{ top: H / 2 - 40, transform: 'translateX(-50%)' }}>Workspace</span>
        {nodes.map((n, i) => <button key={n.id} type="button" ref={(e) => { labels.current[i] = e; }} onClick={() => onSelect(n.id)} className="absolute left-0 top-0 min-h-11 truncate rounded-control bg-paper/90 px-2 text-xs leading-tight font-semibold" style={{ width: LABEL_W }}><span className="block truncate">{n.name}</span><span className="font-normal" style={{ color: statusColor(n.status) }}>{statusWord(n.status)}</span></button>)}
      </div>}
      <ul className="grid content-start">{nodes.map((n) => <li key={n.id} className="border-b border-divider last:border-0"><button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left hover:underline" onClick={() => onSelect(n.id)}><span className="min-w-0 truncate font-semibold">{n.name}</span><StatusBadge status={n.status} /></button>{n.dependencies.length > 0 && <p className="pb-2 text-xs text-ink-2">Depends on {n.dependencies.map((d) => nodes.find((x) => x.id === d)?.name).filter(Boolean).join(', ')}</p>}</li>)}</ul>
    </div>
    {!list && <p className="mt-3 text-xs text-ink-2">Solid lines show workspace membership only.{deps && ' Dashed arrows: Owner-defined dependency. They do not show what caused a failure.'}</p>}
  </Card>;
}
