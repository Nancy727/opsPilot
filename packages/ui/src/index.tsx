import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { useId } from 'react';
export type UiStatus = 'unknown' | 'healthy' | 'suspect' | 'degraded' | 'down' | 'recovering' | 'paused' | 'maintenance';
const S: Record<UiStatus, { word: string; tone: string; shape: 'circle' | 'diamond' | 'triangle' | 'square' | 'half' | 'bars' | 'wrench' }> = {
  healthy: { word: 'Healthy', tone: 'healthy', shape: 'circle' }, suspect: { word: 'Suspect', tone: 'warning', shape: 'diamond' }, degraded: { word: 'Degraded', tone: 'warning', shape: 'diamond' }, down: { word: 'Down', tone: 'critical', shape: 'triangle' },
  recovering: { word: 'Recovering', tone: 'warning', shape: 'half' }, unknown: { word: 'Unknown', tone: 'ink-2', shape: 'square' }, paused: { word: 'Paused', tone: 'ink-2', shape: 'bars' }, maintenance: { word: 'Maintenance', tone: 'ink-2', shape: 'wrench' },
};
export const statusWord = (s: UiStatus) => S[s].word;
export const statusColor = (s: UiStatus) => `var(--${S[s].tone})`;
/** One shape per state, repeated in cards, map, charts and lists, so colour is never the only signal. */
export function StatusShape({ status, size = 16 }: { status: UiStatus; size?: number }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinejoin: 'round' as const };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" className="shrink-0" style={{ color: statusColor(status) }}>
    {{ circle: <circle cx="8" cy="8" r="6" fill="currentColor" />, diamond: <path d="M8 1.5 14.5 8 8 14.5 1.5 8Z" fill="currentColor" />, triangle: <g {...p}><path d="M8 2 15 14H1Z" /><path d="M8 6.5v3M8 11.6v.1" /></g>, square: <rect x="2.5" y="2.5" width="11" height="11" rx="1" strokeDasharray="3 2" {...p} />, half: <g><circle cx="8" cy="8" r="6" {...p} /><path d="M8 2a6 6 0 0 1 0 12Z" fill="currentColor" /></g>, bars: <path d="M5 3v10M11 3v10" {...p} />, wrench: <g {...p}><path d="M3 13 9 7M9 3a4 4 0 0 0 4 4l-2 2a4 4 0 0 1-4-4Z" /></g> }[S[status].shape]}
  </svg>;
}
export const StatusBadge = ({ status, large }: { status: UiStatus; large?: boolean }) => <span className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap font-semibold ${large ? 'text-xl' : 'text-sm'}`} style={{ color: statusColor(status) }}><StatusShape status={status} size={large ? 20 : 16} />{S[status].word}</span>;

type Tone = 'primary' | 'secondary' | 'danger' | 'quiet';
const tones: Record<Tone, string> = { primary: 'bg-accent text-on-accent border-accent hover:bg-accent-hover', secondary: 'bg-paper text-ink border-control hover:bg-muted-bg', danger: 'bg-paper text-critical border-critical hover:bg-critical-bg', quiet: 'bg-transparent text-ink border-transparent hover:bg-muted-bg' };
export const buttonClass = (tone: Tone = 'secondary', extra = '') => `inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-control border px-4 py-2 text-sm font-semibold no-underline transition-colors duration-160 disabled:cursor-not-allowed disabled:opacity-60 ${tones[tone]} ${extra}`;
export function Button({ tone, busy, className = '', children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; busy?: boolean }) { return <button type="button" {...p} disabled={p.disabled || busy} aria-busy={busy || undefined} className={buttonClass(tone, className)}>{busy ? 'Working…' : children}</button>; }
export const Card = ({ className = '', as: As = 'section', ...p }: HTMLAttributes<HTMLElement> & { as?: 'section' | 'article' | 'div' | 'form'; noValidate?: boolean }) => <As {...p} className={`rounded-card bg-paper p-5 transition-shadow duration-160 ${className}`} />;

const field = 'w-full min-h-11 rounded-control border border-control bg-paper px-3 py-2 text-base text-ink aria-invalid:border-critical';
interface FieldProps { label: string; hint?: ReactNode; error?: string | undefined; children: (a: { id: string; className: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactNode }
export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId(), d = [hint && `${id}h`, error && `${id}e`].filter(Boolean).join(' ');
  return <div className="grid gap-1"><label htmlFor={id} className="text-sm font-semibold">{label}</label>{children({ id, className: field, ...(d ? { 'aria-describedby': d } : {}), ...(error ? { 'aria-invalid': true as const } : {}) })}{hint && <p id={`${id}h`} className="text-sm text-ink-2">{hint}</p>}{error && <p id={`${id}e`} className="text-sm font-semibold text-critical">{error}</p>}</div>;
}
export const Input = (p: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode; error?: string | undefined; ref?: React.Ref<HTMLInputElement> }) => { const { label, hint, error, ...r } = p; return <Field label={label} hint={hint} error={error}>{(a) => <input {...r} {...a} />}</Field>; };
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement> & { label: string; hint?: ReactNode; error?: string | undefined; ref?: React.Ref<HTMLSelectElement> }) => { const { label, hint, error, ...r } = p; return <Field label={label} hint={hint} error={error}>{(a) => <select {...r} {...a} />}</Field>; };
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: ReactNode; error?: string | undefined; ref?: React.Ref<HTMLTextAreaElement> }) => { const { label, hint, error, className = '', ...r } = p; return <Field label={label} hint={hint} error={error}>{(a) => <textarea {...r} {...a} className={`${a.className} ${className}`} />}</Field>; };
export const Skeleton = ({ height = 160, label = 'Loading' }: { height?: number; label?: string }) => <div role="status" aria-label={label} className="rounded-card bg-muted-bg" style={{ height }} />;
export const Empty = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => <Card as="div" className="grid max-w-2xl justify-items-start gap-3"><h2 className="text-xl font-semibold">{title}</h2><div className="text-ink-2">{children}</div>{action}</Card>;
export const Notice = ({ tone = 'info', title, children, action }: { tone?: 'info' | 'critical' | 'warning' | 'healthy'; title?: string; children?: ReactNode; action?: ReactNode }) => { const c = tone === 'info' ? 'bg-muted-bg text-ink' : tone === 'critical' ? 'bg-critical-bg text-critical' : tone === 'warning' ? 'bg-warning-bg text-warning' : 'bg-healthy-bg text-healthy'; return <div className={`flex flex-wrap items-center justify-between gap-3 rounded-control px-4 py-3 text-sm ${c}`}><div>{title && <p className="font-semibold">{title}</p>}{children && <div>{children}</div>}</div>{action}</div>; };
/** Text summary that accompanies every chart. */
export const ChartSummary = ({ children }: { children: ReactNode }) => <p className="text-sm text-ink-2">{children}</p>;
