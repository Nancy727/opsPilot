import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Outlet, useLocation } from 'react-router';
const Buddy = lazy(() => import('./Buddy'));
class Quiet extends Component<{ children: ReactNode }, { bad: boolean }> { override state = { bad: false }; static getDerivedStateFromError() { return { bad: true }; } override render() { return this.state.bad ? null : this.props.children; } }
/** One Buddy for the whole app, so a conversation survives moving between pages. It loads after the page is ready. */
export function Root() {
  const { pathname } = useLocation(), [ready, setReady] = useState(false);
  useEffect(() => { const ric = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 300)); let id = 0; const go = () => { id = ric(() => setReady(true)); }; if (document.readyState === 'complete') go(); else addEventListener('load', go, { once: true }); return () => { removeEventListener('load', go); (window.cancelIdleCallback ?? clearTimeout)(id); }; }, []);
  // A published status page belongs to its owner's visitors, so Buddy stays off it.
  const away = /^\/(status|auth)\//.test(pathname);
  return <><Outlet />{ready && !away && <Quiet><Suspense fallback={null}><Buddy /></Suspense></Quiet>}</>;
}
