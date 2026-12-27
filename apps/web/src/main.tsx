import { Skeleton } from '@opspilot/ui';
import { QueryClientProvider } from '@tanstack/react-query';
import { lazy, StrictMode, Suspense, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider, useRouteError } from 'react-router';
import { Root } from './buddy/Root';
import { AppShell, PublicShell } from './components/shell';
import { queryClient } from './lib/api';
import { applyPrefs } from './lib/store';
import './styles.css';
applyPrefs();
const page = <T extends Record<string, unknown>>(load: () => Promise<T>, name: keyof T, props: object = {}) => { const C = lazy(async () => ({ default: (await load())[name] as ComponentType })); return <Suspense fallback={<div className="min-h-dvh pt-6"><Skeleton height={420} /></div>}><C {...props} /></Suspense>; };
const pub = () => import('./pages/public'), mon = () => import('./pages/monitors'), inc = () => import('./pages/incidents'), ws = () => import('./pages/workspace'), pipes = () => import('./pages/pipelines');
function Crash() { const e = useRouteError() as Error | undefined; const stale = /dynamically imported module|Importing a module/i.test(e?.message ?? ''); return <main className="mx-auto max-w-xl p-8"><h1 className="mb-3 text-2xl font-bold">{stale ? 'A new version is available' : 'This page could not be shown'}</h1><p className="mb-5 text-ink-2">{stale ? 'Reload to use it.' : 'Your data is unchanged. Reload to try again.'}</p><button type="button" className="min-h-11 rounded-control bg-accent px-4 font-semibold text-on-accent" onClick={() => location.reload()}>Reload</button></main>; }
const router = createBrowserRouter([{ element: <Root />, errorElement: <Crash />, children: [
  { element: <PublicShell />, errorElement: <Crash />, children: [
    { path: '/', element: page(pub, 'Landing') }, { path: '/ai', element: page(() => import('./pages/try-ai'), 'default') }, { path: '/demo', element: page(() => import('./pages/demo'), 'default') }, { path: '/tools', element: page(() => import('./pages/tools'), 'default', { mode: 'logs' }) }, { path: '/tools/logs', element: page(() => import('./pages/tools'), 'default', { mode: 'logs' }) }, { path: '/tools/config', element: page(() => import('./pages/tools'), 'default', { mode: 'config' }) },
    { path: '/login', element: page(pub, 'Login') }, { path: '/auth/complete', element: page(pub, 'Complete') }, { path: '/status/:slug', element: page(() => import('./pages/public-status'), 'default') }, { path: '/privacy', element: page(pub, 'Privacy') }, { path: '/limits', element: page(pub, 'Limits') }, { path: '/help', element: page(pub, 'Help') }, { path: '*', element: page(pub, 'Missing') },
  ] },
  { path: '/app', element: <AppShell />, errorElement: <Crash />, children: [
    { index: true, element: page(() => import('./pages/overview'), 'default') }, { path: 'boards/:id', element: page(ws, 'Boards') }, { path: 'pipelines', element: page(pipes, 'Pipelines') }, { path: 'pipelines/:id', element: page(pipes, 'PipelineRunPage') }, { path: 'infrastructure', element: page(() => import('./pages/infrastructure'), 'default') }, { path: 'copilot', element: page(() => import('./pages/copilot'), 'default') }, { path: 'monitors', element: page(mon, 'Monitors') }, { path: 'monitors/new', element: page(mon, 'NewMonitor') }, { path: 'monitors/:id', element: page(mon, 'MonitorDetail') }, { path: 'incidents', element: page(inc, 'Incidents') }, { path: 'incidents/:id', element: page(inc, 'IncidentDetailPage') },
    { path: 'deployments', element: page(ws, 'Deployments') }, { path: 'assistant', element: page(inc, 'Assistant') }, { path: 'knowledge', element: page(ws, 'Knowledge') }, { path: 'status', element: page(ws, 'StatusAdmin') }, { path: 'integrations', element: page(ws, 'Integrations') }, { path: 'settings', element: page(ws, 'SettingsPage') }, { path: '*', element: page(pub, 'Missing') },
  ] },
] }]);
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider></StrictMode>);
