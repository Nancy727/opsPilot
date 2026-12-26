import type { PublicStatus } from '@opspilot/contracts';
import { Card, Skeleton, StatusBadge } from '@opspilot/ui';
import { useParams } from 'react-router';
import { Failure, useLiveStatus, useTitle } from '../components/common';
import { DayHistory } from '../components/spark';
import { useGet } from '../lib/api';
import { pct, Time, words } from '../lib/format';
export function StatusView({ s, at }: { s: PublicStatus; at?: number }) {
  const live = useLiveStatus();
  return <div className="grid gap-5">{s.maintenance.map((m, i) => <Card key={i} as="div"><p className="font-semibold">Maintenance: {m.service}</p><p>{m.message}</p><p className="text-sm text-ink-2"><Time iso={m.startsAt} /> to <Time iso={m.endsAt} /></p></Card>)}
    <Card><h2 className="sr-only">Services</h2><ul className="grid gap-5">{s.services.map((x, i) => <li key={i} className="border-t border-divider pt-5 first:border-0 first:pt-0"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-xl font-semibold">{x.name}</h3><StatusBadge status={live(x, at)} /></div><p className="mb-2 text-sm text-ink-2">Last check <Time iso={x.lastCheckAt} relative /></p>{x.history.length > 0 && <><DayHistory days={x.history} /><p className="mt-1 text-sm">{pct(x.availability)} of known checks succeeded over {x.history.length} {x.history.length === 1 ? 'day' : 'days'}, with {pct(x.coverage)} of expected checks recorded.</p><details><summary className="min-h-11 py-2 text-sm font-semibold">Show daily table</summary><table className="data-table"><thead><tr><th>Day (UTC)</th><th>Availability</th><th>Coverage</th></tr></thead><tbody>{[...x.history].reverse().map((d) => <tr key={d.day}><td>{d.day.slice(0, 10)}</td><td>{pct(d.availability)}</td><td>{pct(d.coverage)}</td></tr>)}</tbody></table></details></>}</li>)}</ul></Card>
    {s.updates.length > 0 && <Card><h2 className="mb-3 text-xl font-semibold">Updates</h2><ul className="grid gap-4">{s.updates.map((u, i) => <li key={i}><p className="font-semibold">{words(u.state)}</p><p>{u.text}</p><p className="text-sm text-ink-2"><Time iso={u.at} /></p></li>)}</ul></Card>}<p className="text-sm text-ink-2">Checks come from one location and may miss short or regional problems.</p></div>;
}
export default function PublicStatusPage() {
  const { slug = '' } = useParams(), q = useGet('GET /public/status/:slug', { params: { slug } }, { poll: 60_000 }); useTitle(q.data?.title ?? 'Service status');
  return <div className="mx-auto max-w-3xl py-8">{q.isPending ? <Skeleton height={400} /> : q.data ? <><h1 tabIndex={-1} className="mb-6 text-4xl font-bold">{q.data.title}</h1><StatusView s={q.data} at={q.dataUpdatedAt} /></> : <><h1 tabIndex={-1} className="mb-4 text-2xl font-bold">This status page is not available</h1>{(q.error as { status?: number } | null)?.status === 404 ? <p>The address may be wrong, or the owner has not published a page here.</p> : <Failure error={q.error} retry={() => void q.refetch()} />}</>}</div>;
}
