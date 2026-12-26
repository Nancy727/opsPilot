import type { Monitor } from '@opspilot/contracts';
import { Button, buttonClass, Card, Empty, Select, Skeleton, StatusBadge, StatusShape } from '@opspilot/ui';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CommandCenter } from '../components/command-center';
import { DeploymentCard, FixCard, IncidentCard, ServiceCard } from '../components/cards';
import { Failure, Masonry, Overlay, PageHead, useLiveStatus } from '../components/common';
import { ServiceMap } from '../components/service-map';
import { useGet } from '../lib/api';
import { ms, Time, words } from '../lib/format';
import { setPrefs, useMedia, useNow, usePrefs } from '../lib/store';
const RANGES = { '24h': 864e5, '7d': 6048e5, '30d': 2592e6 } as const;
export function ServiceDrawer({ m, onClose }: { m: Monitor | undefined; onClose: () => void }) {
  return <Overlay side open={!!m} onOpenChange={(o) => { if (!o) onClose(); }} title={m?.name ?? ''}>{m && <div className="grid gap-4"><StatusBadge status={m.status} large /><p className="text-ink-2">{m.statusReason}</p><dl className="grid grid-cols-2 gap-3 text-sm"><dt className="text-ink-2">Last check</dt><dd><Time iso={m.lastCheckAt} /></dd><dt className="text-ink-2">Result</dt><dd>{m.lastReason ?? 'No data'}</dd><dt className="text-ink-2">Latency</dt><dd>{ms(m.lastLatencyMs)}</dd><dt className="text-ink-2">Environment</dt><dd>{words(m.environment)}</dd></dl>{m.activeIncidentId && <Link className={buttonClass('danger')} to={`/app/incidents/${m.activeIncidentId}`}>Open incident</Link>}<Link className={buttonClass('primary')} to={`/app/monitors/${m.id}`}>View history</Link></div>}</Overlay>;
}
export default function Overview() {
  const q = useGet('GET /overview', {}, { poll: 60_000 }), prefs = usePrefs(), cmd = useGet('GET /command', {}, { poll: 120_000 }), nav = useNavigate(), live = useLiveStatus(), phone = useMedia('(max-width: 767px)'), now = useNow(), [sp, set] = useSearchParams(), [filter, setFilter] = useState('all'), [range, setRange] = useState<keyof typeof RANGES>('7d');
  const d = q.data, at = q.dataUpdatedAt, mons = useMemo(() => d?.monitors.map((m) => ({ ...m, status: live(m, at) })) ?? [], [d, at, live]);
  if (q.isPending) return <><PageHead title="Overview" /><div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">{[420, 260, 220].map((h) => <Skeleton key={h} height={h} label="Loading your services" />)}</div></>;
  if (!d) return <><PageHead title="Overview" /><Failure error={q.error} retry={() => void q.refetch()} /></>;
  const active = d.incidents.filter((i) => i.lifecycle !== 'resolved'), critical = active.filter((i) => i.severity === 'critical'), since = now - RANGES[range];
  const match = (s: string) => filter === 'all' || (filter === 'healthy' ? s === 'healthy' : filter === 'down' ? s === 'down' : filter === 'degraded' ? ['degraded', 'suspect', 'recovering'].includes(s) : !['healthy', 'down', 'degraded', 'suspect', 'recovering'].includes(s));
  const inRange = (iso: string) => Date.parse(iso) >= since, shown = mons.filter((m) => match(m.status)), sel = mons.find((m) => m.id === sp.get('service')), open = (id: string) => { set((p) => { p.set('service', id); return p; }); };
  const count = (f: string[]) => mons.filter((m) => f.includes(m.status)).length;
  const extra = (cmd.data?.graph ?? []).filter((g) => mons.some((m) => m.id === g.monitorId)).slice(0, 6), nodes = [...mons.map((m) => ({ id: m.id, name: m.name, status: m.status, dependencies: m.dependencies })), ...extra.map((g) => ({ id: g.id, name: g.name, status: g.status, dependencies: [], parent: g.monitorId, kind: g.kind === 'container' ? 'Container' : 'Pipeline' }))];
  const map = mons.length ? [<div key="map" className="xl:col-span-2"><ServiceMap nodes={nodes} onSelect={(id) => { const g = extra.find((x) => x.id === id); if (g) nav(g.link); else open(id); }} /></div>] : [];
  const inc = [...active, ...d.incidents.filter((i) => i.lifecycle === 'resolved' && inRange(i.detectedAt)).slice(0, 2)].map((i) => <IncidentCard key={i.id} i={i} />), svc = shown.map((m) => <ServiceCard key={m.id} m={m} spark={d.sparklines[m.id] ?? []} at={at} />);
  const rest = [...d.deployments.filter((x) => inRange(x.at)).map((x) => <DeploymentCard key={x.id} d={x} />), ...d.fixes.map((x) => <FixCard key={x.id} d={x} />)];
  return <><PageHead title="Overview" sub={<>Updated <Time iso={new Date(at).toISOString()} relative />{q.isError && '. Refreshing failed, so this may be out of date.'}</>}><Link id="add-monitor" to="/app/monitors/new" className={buttonClass('primary')}><Plus aria-hidden size={18} />Add monitor</Link></PageHead>
    {critical.length > 0 && <div role="alert" className="mb-5 rounded-card bg-critical-bg px-5 py-4 text-critical"><div className="flex flex-wrap items-center justify-between gap-3"><p className="flex items-center gap-3 font-semibold"><StatusShape status="down" size={22} />{critical.length === 1 ? `${critical[0]!.service} has a critical incident. ${critical[0]!.summary}` : `${critical.length} services have critical incidents.`}</p><Link to={critical.length === 1 ? `/app/incidents/${critical[0]!.id}` : '/app/incidents?lifecycle=active'} className={buttonClass('danger')}>Investigate</Link></div></div>}
    <CommandCenter />
    {mons.length === 0 ? <Empty title="Add your first service" action={<Link to="/app/monitors/new" className={buttonClass('primary')}>Add monitor</Link>}><p>You need a health URL on vercel.app, onrender.com or netlify.app, and a way to publish one small text file there to prove it is yours.</p></Empty> : <>
      <ul aria-label="Service counts" className="mb-5 flex flex-wrap gap-x-8 gap-y-2">{([['healthy', 'healthy', ['healthy']], ['degraded', 'degraded', ['degraded', 'suspect', 'recovering']], ['down', 'down', ['down']], ['unknown', 'unknown or paused', ['unknown', 'paused', 'maintenance']]] as const).map(([s, w, f]) => <li key={s} className="flex items-center gap-2"><StatusShape status={s} /><span><strong className="tabular-nums">{count([...f])}</strong> {w}</span></li>)}</ul>
      <div id="overview-filters" className="no-print mb-5 flex flex-wrap items-end gap-3"><div className="w-44"><Select label="Show services" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">All states</option><option value="down">Down</option><option value="degraded">Degraded</option><option value="healthy">Healthy</option><option value="unknown">Unknown or paused</option></Select></div><div className="w-44"><Select label="Past events from" value={range} onChange={(e) => setRange(e.target.value as keyof typeof RANGES)}><option value="24h">Last 24 hours</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option></Select></div><Button aria-pressed={prefs.view === 'list'} onClick={() => setPrefs({ view: prefs.view === 'list' ? 'board' : 'list' })}>{prefs.view === 'list' ? 'Show board' : 'Show compact list'}</Button></div>
      {prefs.view === 'list' ? <Card><div className="overflow-x-auto"><table className="data-table"><thead><tr><th>Service</th><th>Status</th><th>Latency</th><th>Last check</th></tr></thead><tbody>{shown.map((m) => <tr key={m.id}><td><Link to={`/app/monitors/${m.id}`}>{m.name}</Link></td><td><StatusBadge status={m.status} /></td><td>{ms(m.lastLatencyMs)}</td><td><Time iso={m.lastCheckAt} relative /></td></tr>)}</tbody></table></div></Card> : <Masonry>{phone ? [...inc, ...svc, ...map, ...rest] : [...map, ...inc, ...svc, ...rest]}</Masonry>}
      {shown.length === 0 && <p className="mt-4 text-ink-2">No services match this filter. Active incidents are always shown.</p>}</>}
    <ServiceDrawer m={sel} onClose={() => set((p) => { p.delete('service'); return p; })} /></>;
}
