import React, { useEffect, useState } from 'react';
import { apiClient, getStoredToken } from './lib/api';
import {
  parseInitialFunnelContext,
  saveFunnelSelection,
  type FunnelIntent,
} from './lib/funnel';
import { FunnelLanding } from './components/FunnelLanding';
import { LoginView } from './components/LoginView';
import { AuditListView } from './components/AuditListView';
import { AuditWorkspace } from './components/AuditWorkspace';

type AppView = 'landing' | 'login' | 'app';

export function App() {
  const initial = parseInitialFunnelContext();
  const [authenticated, setAuthenticated] = useState<boolean>(() => Boolean(getStoredToken()));
  const [intent, setIntent] = useState<FunnelIntent>(initial.intent);
  const [jurisdiction, setJurisdiction] = useState<string>(initial.jurisdiction);
  const [view, setView] = useState<AppView>(() => {
    if (getStoredToken()) return 'app';
    return initial.initialRoute === 'app' ? 'login' : initial.initialRoute;
  });
  const [selectedAuditId, setSelectedAuditId] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('audit');
  });

  useEffect(() => {
    const url = new URL(window.location.href);
    if (selectedAuditId) url.searchParams.set('audit', selectedAuditId);
    else url.searchParams.delete('audit');
    window.history.replaceState({}, '', url.toString());
  }, [selectedAuditId]);

  function handleEnterWorkspace(nextIntent: FunnelIntent, nextState: string) {
    setIntent(nextIntent);
    setJurisdiction(nextState);
    saveFunnelSelection(nextIntent, nextState);
    if (authenticated) {
      setSelectedAuditId(null);
      setView('app');
    } else {
      setView('login');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  async function handleSignOut() {
    await apiClient.logout();
    setSelectedAuditId(null);
    setAuthenticated(false);
    setView('landing');
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div
          className="brand"
          style={{ cursor: 'pointer' }}
          onClick={() => {
            setSelectedAuditId(null);
            setView(authenticated ? 'app' : 'landing');
          }}
        >
          <span className="brand-mark">A</span>
          <span>AuditShock</span>
        </div>

        {!authenticated && view === 'landing' && (
          <nav className="nav-links" aria-label="Primary navigation">
            <a href="#calculator">Calculator</a>
            <a href="#features">What We Catch</a>
            <a href="#states">US States</a>
            <a href="#pricing">Pricing</a>
            <a href="#faq">FAQ</a>
          </nav>
        )}

        <div className="row">
          {authenticated ? (
            <>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setSelectedAuditId(null);
                  setView(view === 'landing' ? 'app' : 'landing');
                }}
              >
                {view === 'landing' ? 'My Audits' : 'Calculator & Overview'}
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleSignOut()}>
                Sign Out
              </button>
            </>
          ) : view === 'landing' ? (
            <>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setView('login')}
              >
                Sign In
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => handleEnterWorkspace(intent, jurisdiction)}
              >
                Start Free Scan
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setView('landing')}
            >
              Back to Overview
            </button>
          )}
        </div>
      </header>

      <main style={{ flex: 1 }}>
        {view === 'landing' ? (
          <FunnelLanding
            initialIntent={intent}
            initialState={jurisdiction}
            onEnterWorkspace={handleEnterWorkspace}
          />
        ) : !authenticated || view === 'login' ? (
          <LoginView
            intent={intent}
            jurisdiction={jurisdiction}
            onBackToLanding={() => setView('landing')}
            onAuthenticated={() => {
              setAuthenticated(true);
              setView('app');
            }}
          />
        ) : selectedAuditId ? (
          <AuditWorkspace auditId={selectedAuditId} onBack={() => setSelectedAuditId(null)} />
        ) : (
          <AuditListView
            defaultMode={intent}
            defaultJurisdiction={jurisdiction}
            onSelectAudit={(id) => setSelectedAuditId(id)}
          />
        )}
      </main>
    </div>
  );
}
