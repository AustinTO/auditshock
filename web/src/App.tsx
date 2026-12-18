import React, { useEffect, useState } from 'react';
import { apiClient, getStoredToken } from './lib/api';
import { LoginView } from './components/LoginView';
import { AuditListView } from './components/AuditListView';
import { AuditWorkspace } from './components/AuditWorkspace';

export function App() {
  const [authenticated, setAuthenticated] = useState<boolean>(() => Boolean(getStoredToken()));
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

  async function handleSignOut() {
    await apiClient.logout();
    setSelectedAuditId(null);
    setAuthenticated(false);
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand" style={{ cursor: 'pointer' }} onClick={() => setSelectedAuditId(null)}>
          <span className="brand-mark">A</span>
          <span>AuditShock 2.0</span>
        </div>
        {authenticated && (
          <div className="row">
            <span className="muted" style={{ fontSize: 13 }}>
              100% Cloudflare Workers AI (Zero Data Retention)
            </span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleSignOut()}>
              Sign Out
            </button>
          </div>
        )}
      </header>

      <main style={{ flex: 1 }}>
        {!authenticated ? (
          <LoginView onAuthenticated={() => setAuthenticated(true)} />
        ) : selectedAuditId ? (
          <AuditWorkspace auditId={selectedAuditId} onBack={() => setSelectedAuditId(null)} />
        ) : (
          <AuditListView onSelectAudit={(id) => setSelectedAuditId(id)} />
        )}
      </main>
    </div>
  );
}
