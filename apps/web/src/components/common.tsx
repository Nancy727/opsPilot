import * as Dialog from '@radix-ui/react-dialog';
import type { Board, Monitor, Pin } from '@opspilot/contracts';
import { Button, Input, Notice, type UiStatus } from '@opspilot/ui';
import { Bookmark, BookmarkCheck, Copy, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode, Children, isValidElement } from 'react';
import { ApiError, useGet, useSend } from '../lib/api';
import { announce, useNow, useOnline } from '../lib/store';

export function useTitle(t: string) { useEffect(() => { document.title = `${t} · OpsPilot`; }, [t]); }
export function PageHead({ title, children, sub }: { title: string; children?: ReactNode; sub?: ReactNode }) { useTitle(title); return <div className="mb-6 flex flex-wrap items-end justify-between gap-4"><div className="min-w-0"><h1 className="text-2xl font-bold" tabIndex={-1}>{title}</h1>{sub && <div className="mt-1 text-sm text-ink-2">{sub}</div>}</div>{children && <div className="no-print flex flex-wrap gap-3">{children}</div>}</div>; }
export function Overlay({ open, onOpenChange, title, description, side, children }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; side?: boolean; children: ReactNode }) {
  // These dialogs open from state, not from a Radix trigger, so the opener is remembered here.
  const opener = useRef<HTMLElement | null>(null);
  return <Dialog.Root open={open} onOpenChange={onOpenChange}><Dialog.Portal><Dialog.Overlay className="overlay z-40" /><Dialog.Content className={`${side ? 'drawer' : 'modal'} z-50`} onOpenAutoFocus={() => { opener.current = document.activeElement as HTMLElement | null; }} onCloseAutoFocus={(e) => { e.preventDefault(); if (opener.current?.isConnected) opener.current.focus(); }} {...(description ? {} : { 'aria-describedby': undefined })}><div className="mb-4 flex items-start justify-between gap-4"><Dialog.Title className="text-xl font-semibold">{title}</Dialog.Title><Dialog.Close className="-m-2 inline-flex size-11 shrink-0 items-center justify-center rounded-control hover:bg-muted-bg" aria-label="Close"><X aria-hidden size={20} /></Dialog.Close></div>{description && <Dialog.Description className="mb-4 text-ink-2">{description}</Dialog.Description>}{children}</Dialog.Content></Dialog.Portal></Dialog.Root>;
}
/** A button for anything that changes data. It turns off while the browser is offline. */
export function Act(p: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'secondary' | 'danger' | 'quiet'; busy?: boolean }) { const on = useOnline(); return <Button {...p} disabled={p.disabled || !on} title={on ? p.title : 'You are offline'} />; }
export function Confirm({ trigger, title, body, word, action, onConfirm, busy, error }: { trigger: (open: () => void) => ReactNode; title: string; body: ReactNode; word?: string; action: string; onConfirm: () => Promise<unknown>; busy?: boolean; error?: ApiError | null }) {
  const [open, setOpen] = useState(false), [v, setV] = useState('');
  return <>{trigger(() => { setV(''); setOpen(true); })}<Overlay open={open} onOpenChange={setOpen} title={title}><form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (!word || v.trim() === word) onConfirm().then(() => setOpen(false), () => {}); }}><div className="text-ink-2">{body}</div>{word && <Input label={`Type “${word}” to confirm`} value={v} onChange={(e) => setV(e.target.value)} autoComplete="off" />}{error && <Failure error={error} />}<div className="flex flex-wrap justify-end gap-3"><Button onClick={() => setOpen(false)}>Keep it</Button><Act tone="danger" type="submit" {...(busy ? { busy } : {})} disabled={!!word && v.trim() !== word}>{action}</Act></div></form></Overlay></>;
}
export function Failure({ error, retry }: { error: unknown; retry?: () => void }) {
  const e = error as ApiError, wait = e.retryAfterSeconds;
  return <div role="alert"><Notice tone="critical" title={e.message || 'Something went wrong.'} action={retry && <Button onClick={retry}>Try again</Button>}>{wait ? `You can try again in ${wait > 90 ? `${Math.ceil(wait / 60)} minutes` : `${wait} seconds`}. ` : ''}{e.requestId ? `Reference ${e.requestId}` : ''}</Notice></div>;
}
export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) { const [s, set] = useState(label); return <Button onClick={async () => { try { await navigator.clipboard.writeText(text); set('Copied'); announce('Copied'); } catch { set('Select and copy the text'); } setTimeout(() => set(label), 2500); }}><Copy aria-hidden size={16} />{s}</Button>; }
/** If the API stops answering, age alone turns a saved status into Unknown. */
export function useLiveStatus() { const now = useNow(); return (m: Pick<Monitor, 'status' | 'lastCheckAt'>, fetchedAt = now): UiStatus => (now - fetchedAt > 120_000 && !['paused', 'maintenance'].includes(m.status) && (!m.lastCheckAt || now - Date.parse(m.lastCheckAt) > 7 * 60_000) ? 'unknown' : m.status); }

/** Masonry in source order. Spans are measured in one animation frame. If anything fails it stays an ordinary grid. */
export function Masonry({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null), n = Children.count(children);
  useLayoutEffect(() => {
    const el = ref.current; if (!el || typeof ResizeObserver === 'undefined') return;
    let raf = 0;
    const measure = () => { raf = 0; const items = [...el.children] as HTMLElement[], hs = items.map((i) => (i.firstElementChild as HTMLElement | null)?.getBoundingClientRect().height ?? 0); if (hs.some((h) => h <= 0)) { delete el.dataset.measured; items.forEach((i) => (i.style.gridRowEnd = '')); return; } el.dataset.measured = ''; items.forEach((i, k) => { i.style.gridRowEnd = `span ${Math.ceil((hs[k]! + 20) / 4)}`; }); };
    const queue = () => { if (!raf) raf = requestAnimationFrame(measure); }, ro = new ResizeObserver(queue);
    for (const i of el.children) if (i.firstElementChild) ro.observe(i.firstElementChild); measure();
    return () => { ro.disconnect(); cancelAnimationFrame(raf); };
  }, [n, children]);
  return <div ref={ref} className="masonry">{Children.map(children, (c) => (isValidElement<{ className?: string }>(c) ? <div className={`min-w-0 ${c.props.className?.includes('col-span') ? c.props.className : ''}`}>{c}</div> : null))}</div>;
}
export function SaveButton({ pin, name }: { pin: Pin; name: string }) {
  const [open, setOpen] = useState(false), [nn, setNn] = useState(''), boards = useGet('GET /boards'), put = useSend('PUT /boards/:id/pins', { refresh: ['GET /boards'] }), create = useSend('POST /boards', { refresh: ['GET /boards'] });
  const has = (b: Board) => b.pins.some((p) => p.resourceId === pin.resourceId && p.resourceType === pin.resourceType), saved = boards.data?.some(has);
  const toggle = (b: Board) => put.mutate({ params: { id: b.id }, body: { version: b.version, pins: has(b) ? b.pins.filter((p) => p.resourceId !== pin.resourceId) : [...b.pins, pin] } }, { onSuccess: () => announce(has(b) ? `Removed from ${b.name}` : `Saved to ${b.name}`) });
  return <><Button tone="quiet" className="-m-2 px-3" aria-label={`Save ${name} to a board`} onClick={() => setOpen(true)}>{saved ? <BookmarkCheck aria-hidden size={18} /> : <Bookmark aria-hidden size={18} />}<span className="sr-only">{saved ? 'Saved' : 'Save'}</span></Button>
    <Overlay open={open} onOpenChange={setOpen} title={`Save “${name}”`}><div className="grid gap-4">{(put.error || create.error) && <Failure error={put.error ?? create.error} />}{boards.data?.length === 0 && <p className="text-ink-2">You have no boards yet. Create one to group services, incidents and fixes.</p>}<ul className="grid gap-2">{boards.data?.map((b) => <li key={b.id}><label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-accent" checked={has(b)} aria-busy={put.isPending || undefined} onChange={() => { if (!put.isPending) toggle(b); }} />{b.name}<span className="text-sm text-ink-2">{b.pins.length} saved</span></label></li>)}</ul>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (nn.trim()) create.mutate({ body: { name: nn.trim() } }, { onSuccess: (b) => { setNn(''); toggle(b); } }); }}><div className="grow"><Input label="New board name" value={nn} maxLength={80} onChange={(e) => setNn(e.target.value)} /></div><Act type="submit" busy={create.isPending}>Create and save</Act></form></div></Overlay></>;
}
