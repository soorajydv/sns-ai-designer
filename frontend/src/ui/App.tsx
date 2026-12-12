import { useEffect, useState } from 'react';
import { api, hasDemoToken, setDemoToken } from '../api';
import type { Session } from '../types';
import { Brand, ErrorBanner } from './components';
import type { IconName } from './icons';
import { Icon } from './icons';
import { errorText, navigate, useRoute } from './lib';
import { ActivityPage } from './pages/ActivityPage';
import { DesignDetailPage } from './pages/DesignDetailPage';
import { DesignsPage } from './pages/DesignsPage';
import { NewDesignPage } from './pages/NewDesignPage';
import { SharedDesignPage } from './pages/SharedDesignPage';

const roleLabel = { customer: 'Customer', admin: 'Admin', designer: 'Designer' } as const;

export function App() {
  const route = useRoute();
  const hostConnected = Boolean(window.garmentStudio?.getAccessToken);
  const [signedIn, setSignedIn] = useState(() => hostConnected || hasDemoToken());
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const onSharePage = route.segments[0] === 'share';

  useEffect(() => {
    if (!signedIn || onSharePage || session) return;
    api
      .session()
      .then(setSession)
      .catch((e: unknown) => setError(errorText(e, 'Could not load your account.')));
  }, [signedIn, onSharePage, session]);

  useEffect(() => setMenuOpen(false), [route.path]);

  // Share links are public: printers open them without an account.
  if (onSharePage && route.segments[1]) {
    return <SharedDesignPage token={route.segments[1]} />;
  }

  if (!signedIn) {
    return (
      <DemoSignIn
        onSignIn={(role) => {
          setDemoToken(role === 'admin' ? 'demo-admin' : 'demo-customer');
          setSession(null);
          setSignedIn(true);
          navigate('/designs');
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

  const nav: Array<{ key: string; label: string; href: string; icon: IconName }> = [
    { key: 'designs', label: 'Designs', href: '#/designs', icon: 'designs' },
    { key: 'new', label: 'New design', href: '#/new', icon: 'plus' },
    { key: 'activity', label: 'Activity log', href: '#/activity', icon: 'activity' },
  ];

  return (
    <div className={`app ${menuOpen ? 'menu-open' : ''}`}>
      <aside className="sidebar">
        <a href="#/designs" className="sidebar-brand">
          <Brand subtitle="Mockup to print files" />
        </a>
        <nav className="sidebar-nav" aria-label="Main">
          {nav.map((item) => (
            <a
              key={item.key}
              href={item.href}
              className={section === item.key ? 'active' : ''}
              aria-current={section === item.key ? 'page' : undefined}
            >
              <Icon name={item.icon} />
              {item.label}
            </a>
          ))}
        </nav>

        <div className="sidebar-help">
          <strong>How it works</strong>
          <ol>
            <li>Upload the garment mockup and order brief.</li>
            <li>AI draws the flat cutout pieces.</li>
            <li>Check the pieces and approve.</li>
            <li>Send the PSD and PDF to your printer.</li>
          </ol>
        </div>

        <div className="sidebar-account">
          <span className="avatar">
            <Icon name="user" />
          </span>
          <span className="account-text">
            <strong>
              {hostConnected ? 'Workspace account' : session ? roleLabel[session.role] : '…'}
            </strong>
            <small>
              {session?.role === 'customer'
                ? 'Sees own designs'
                : session
                  ? 'Reviews all designs'
                  : 'Connecting'}
            </small>
          </span>
          {!hostConnected && (
            <button className="icon-btn" title="Sign out" aria-label="Sign out" onClick={signOut}>
              <Icon name="logout" />
            </button>
          )}
        </div>
      </aside>

      <header className="mobile-bar">
        <a href="#/designs">
          <Brand />
        </a>
        <button
          className="btn btn-secondary btn-sm"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
        >
          Menu
        </button>
      </header>
      <div className="scrim" onClick={() => setMenuOpen(false)} />

      <main className="main">
        <div className="main-inner">
          <ErrorBanner message={error} onClose={() => setError('')} />
          {page ?? (!error && <div className="page-loading">Loading your workspace…</div>)}
        </div>
      </main>
    </div>
  );
}

function DemoSignIn({ onSignIn }: { onSignIn: (role: 'customer' | 'admin') => void }) {
  return (
    <main className="signin">
      <div className="signin-panel">
        <Brand subtitle="Mockup to print files" />
        <h1>Sign in to continue</h1>
        <p>
          Turn a garment mockup into print-ready cutout pieces, then share a layered Photoshop file
          and a print PDF with your printer.
        </p>
        <div className="signin-options">
          <button className="signin-option" onClick={() => onSignIn('customer')}>
            <span className="avatar">
              <Icon name="user" />
            </span>
            <span>
              <strong>Customer</strong>
              <small>Upload mockups, track your designs and share files.</small>
            </span>
            <Icon name="right" />
          </button>
          <button className="signin-option" onClick={() => onSignIn('admin')}>
            <span className="avatar avatar-admin">
              <Icon name="check" />
            </span>
            <span>
              <strong>Admin / reviewer</strong>
              <small>See every design, check pieces and approve for print.</small>
            </span>
            <Icon name="right" />
          </button>
        </div>
        <p className="signin-note">
          Demo accounts for local development. Connect your real sign-in before going live.
        </p>
      </div>
    </main>
  );
}
