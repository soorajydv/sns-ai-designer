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
import { SizeChartPage } from './pages/SizeChartPage';

const roleLabel = { customer: 'Customer', admin: 'Admin', designer: 'Designer' } as const;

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
      .catch((e: unknown) => setError(errorText(e, 'Could not load your account.')));
  }, [signedIn, onSharePage, session]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route.path]);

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
    else if (section === 'sizes') page = <SizeChartPage session={session} />;
    else if (section === 'activity') page = <ActivityPage route={route} session={session} />;
    else if (section === 'designs' && route.segments[1])
      page = <DesignDetailPage id={route.segments[1]} session={session} />;
    else page = <DesignsPage route={route} session={session} />;
  }

  const nav: Array<{ key: string; label: string; short: string; href: string; icon: IconName }> = [
    { key: 'designs', label: 'Designs', short: 'Designs', href: '#/designs', icon: 'designs' },
    { key: 'sizes', label: 'Size chart', short: 'Sizes', href: '#/sizes', icon: 'ruler' },
    { key: 'activity', label: 'Activity', short: 'Activity', href: '#/activity', icon: 'activity' },
  ];
  const link = (item: (typeof nav)[number], label: string) => (
    <a
      key={item.key}
      href={item.href}
      className={section === item.key ? 'active' : ''}
      aria-current={section === item.key ? 'page' : undefined}
    >
      <Icon name={item.icon} size={18} />
      <span>{label}</span>
    </a>
  );

  return (
    <div className={`app section-${section}`}>
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="topbar">
        <div className="topbar-inner">
          <a href="#/designs" className="topbar-brand" aria-label="Garment Studio, all designs">
            <Brand />
          </a>
          <nav className="topnav" aria-label="Main">
            {nav.map((item) => link(item, item.label))}
          </nav>
          <a className="btn btn-primary topbar-new" href="#/new">
            <Icon name="plus" />
            New design
          </a>
          <div className="account">
            <span className="account-text">
              <strong>
                {hostConnected ? 'Workspace account' : session ? roleLabel[session.role] : '…'}
              </strong>
              <small>
                {session?.role === 'customer'
                  ? 'Own designs'
                  : session
                    ? 'All designs'
                    : 'Connecting'}
              </small>
            </span>
            {!hostConnected && (
              <button className="icon-btn" title="Sign out" aria-label="Sign out" onClick={signOut}>
                <Icon name="logout" size={18} />
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="main" id="main" tabIndex={-1}>
        <ErrorBanner message={error} onClose={() => setError('')} />
        {page ?? (!error && <div className="page-loading">Loading your workspace…</div>)}
      </main>

      <nav className="tabbar" aria-label="Main, mobile">
        {link(nav[0], nav[0].short)}
        {link(nav[1], nav[1].short)}
        {link(nav[2], nav[2].short)}
        <a
          href="#/new"
          className={`tabbar-new ${section === 'new' ? 'active' : ''}`}
          aria-current={section === 'new' ? 'page' : undefined}
        >
          <Icon name="plus" size={18} />
          <span>New</span>
        </a>
      </nav>
    </div>
  );
}

function DemoSignIn({ onSignIn }: { onSignIn: (role: 'customer' | 'admin') => void }) {
  return (
    <main className="signin">
      <div className="signin-art" aria-hidden="true">
        <PatternArt />
      </div>
      <div className="signin-panel">
        <Brand />
        <h1>From jersey mockup to cut-ready files</h1>
        <p>
          Upload a picture. Get flat pattern pieces, a layered Photoshop file and one print file per
          player.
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

/** Flat jersey pieces laid out as a cutting marker. */
function PatternArt() {
  return (
    <svg viewBox="0 0 620 720" preserveAspectRatio="xMidYMid meet">
      <g className="art-piece">
        <path d="M105 60 40 90c8 50 2 95-22 118v300h270V208c-24-23-30-68-22-118l-65-30c-4 46-88 46-96 0Z" />
        <path d="M405 60 340 90c8 50 2 95-22 118v300h270V208c-24-23-30-68-22-118l-65-30c-10 16-86 16-96 0Z" />
        <path d="M20 612c44-8 50-76 132-76s88 68 132 76l-22 72H42Z" />
        <path d="M322 612c44-8 50-76 132-76s88 68 132 76l-22 72H344Z" />
      </g>
      <g className="art-mark">
        <path d="M153 230v210M143 240l10-14 10 14M143 430l10 14 10-14" />
        <path d="M453 230v210M443 240l10-14 10 14M443 430l10 14 10-14" />
        <path d="M152 566v88M454 566v88" />
      </g>
    </svg>
  );
}
