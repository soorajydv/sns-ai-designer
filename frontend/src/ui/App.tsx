import { useEffect, useState } from 'react';
import { api, hasDemoToken, setDemoToken } from '../api';
import type { Session } from '../types';
import { ErrorBanner } from './components';
import { errorText, navigate, useRoute } from './lib';
import { ActivityPage } from './pages/ActivityPage';
import { DesignDetailPage } from './pages/DesignDetailPage';
import { DesignsPage } from './pages/DesignsPage';
import { NewDesignPage } from './pages/NewDesignPage';
import { SharedDesignPage } from './pages/SharedDesignPage';

export function App() {
  const route = useRoute();
  const hostConnected = Boolean(window.garmentStudio?.getAccessToken);
  const [signedIn, setSignedIn] = useState(() => hostConnected || hasDemoToken());
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState('');
  const onSharePage = route.segments[0] === 'share';

  useEffect(() => {
    if (!signedIn || onSharePage || session) return;
    api
      .session()
      .then(setSession)
      .catch((e: unknown) => setError(errorText(e, 'Could not load your session.')));
  }, [signedIn, onSharePage, session]);

  // Share links are public: printers open them without an account.
  if (route.segments[0] === 'share' && route.segments[1]) {
    return <SharedDesignPage token={route.segments[1]} />;
  }

  if (!signedIn) {
    return (
      <DemoSignIn
        onSignIn={(role) => {
          setDemoToken(role === 'admin' ? 'demo-admin' : 'demo-customer');
          setSession(null);
          setSignedIn(true);
        }}
      />
    );
  }

  function signOut() {
    setDemoToken(null);
    setSession(null);
    setSignedIn(false);
    navigate('/designs');
  }

  const section = route.segments[0] ?? 'designs';
  let page = null;
  if (session) {
    if (section === 'new') page = <NewDesignPage />;
    else if (section === 'activity') page = <ActivityPage route={route} session={session} />;
    else if (section === 'designs' && route.segments[1])
      page = <DesignDetailPage id={route.segments[1]} session={session} />;
    else page = <DesignsPage route={route} session={session} />;
  }

  const nav = [
    { key: 'designs', label: 'Designs', href: '#/designs' },
    { key: 'new', label: 'New design', href: '#/new' },
    { key: 'activity', label: 'Activity', href: '#/activity' },
  ];

  return (
    <div className="shell">
      <header className="topbar">
        <a className="brand" href="#/designs">
          <span className="brand-mark">GS</span>
          <span>
            Garment Studio<small>Mockup → print-ready cutouts</small>
          </span>
        </a>
        <nav className="main-nav" aria-label="Main">
          {nav.map((item) => (
            <a
              key={item.key}
              href={item.href}
              className={section === item.key ? 'active' : ''}
              aria-current={section === item.key ? 'page' : undefined}
            >
              {item.label}
            </a>
          ))}
        </nav>
        <div className="account-tools">
          <span className="connection">
            <i />
            {hostConnected
              ? 'Connected workspace'
              : session
                ? `Demo ${session.role === 'customer' ? 'customer' : session.role}`
                : 'Connecting…'}
          </span>
          {!hostConnected && (
            <button className="sign-out" onClick={signOut}>
              Sign out
            </button>
          )}
        </div>
      </header>
      <main className="page">
        <ErrorBanner message={error} onClose={() => setError('')} />
        {page ?? (!error && <div className="page-loading">Loading workspace…</div>)}
      </main>
      <footer>
        <span>GARMENT STUDIO</span>
        <span>AI-generated cutouts are a visual handoff. Verify sizes before production.</span>
      </footer>
    </div>
  );
}

function DemoSignIn({ onSignIn }: { onSignIn: (role: 'customer' | 'admin') => void }) {
  return (
    <main className="signin-shell">
      <a className="brand" href="#/designs">
        <span className="brand-mark">GS</span>
        <span>
          Garment Studio<small>Mockup → print-ready cutouts</small>
        </span>
      </a>
      <section className="signin-card">
        <div className="eyebrow">DEVELOPMENT PREVIEW</div>
        <h1>Choose a demo account</h1>
        <p>Sign in as a sample customer or administrator to explore the workspace.</p>
        <button className="demo-user" onClick={() => onSignIn('customer')}>
          <span className="avatar">C</span>
          <span>
            <strong>Demo Customer</strong>
            <small>customer@demo.local</small>
          </span>
          <span className="user-arrow">↗</span>
        </button>
        <button className="demo-user" onClick={() => onSignIn('admin')}>
          <span className="avatar admin-avatar">A</span>
          <span>
            <strong>Demo Admin</strong>
            <small>admin@demo.local · reviews and approves</small>
          </span>
          <span className="user-arrow">↗</span>
        </button>
        <div className="signin-notice">Demo access is for local development only.</div>
      </section>
    </main>
  );
}
