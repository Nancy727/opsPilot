import type { ReactNode } from 'react';
import { useNow, usePrefs } from './store';
const local = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }), utc = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
export function Time({ iso, relative }: { iso: string | null | undefined; relative?: boolean }): ReactNode {
  const now = useNow(), { utc: u } = usePrefs(); if (!iso) return <span>No data</span>;
  const d = new Date(iso), text = u ? `${utc.format(d)} UTC` : local.format(d);
  return <time dateTime={iso} title={`${utc.format(d)} UTC`}>{relative ? ago(now - d.getTime()) : text}</time>;
}
export const ago = (ms: number): string => { const s = Math.round(ms / 1000); if (s < 0) return `in ${ago(-ms).replace(' ago', '')}`; if (s < 45) return 'just now'; const m = Math.round(s / 60); if (m < 60) return `${m} min ago`; const h = Math.round(m / 60); return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`; };
export const pct = (v: number | null | undefined) => (v === null || v === undefined ? 'No data' : `${(Math.floor(v * 1000) / 10).toFixed(v === 1 ? 0 : 1)}%`);
export const ms = (v: number | null | undefined) => (v === null || v === undefined ? 'No data' : `${Math.round(v)} ms`);
export const words = (s: string) => { const t = s.replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
export function download(name: string, text: string, type = 'text/plain') { const u = URL.createObjectURL(new Blob([text], { type })), a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); }
