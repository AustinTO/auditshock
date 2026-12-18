import React, { useEffect, useState } from 'react';
import { apiClient, type AuditSummaryRow } from '../lib/api';
import { FALLBACK_US_JURISDICTIONS, type JurisdictionOption } from '../lib/jurisdictions';
import { type FunnelIntent } from '../lib/funnel';

interface Props {
  defaultMode?: FunnelIntent;
  defaultJurisdiction?: string;
  onSelectAudit: (auditId: string) => void;
}

export function AuditListView({
  defaultMode = 'BILL_RESCUE',
  defaultJurisdiction = 'SC',
  onSelectAudit,
}: Props) {
  const [audits, setAudits] = useState<AuditSummaryRow[]>([]);
  const [jurisdictions, setJurisdictions] = useState<JurisdictionOption[]>(FALLBACK_US_JURISDICTIONS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<FunnelIntent>(defaultMode);
  const [name, setName] = useState('');
  const [policyStart, setPolicyStart] = useState('2025-01-01');
  const [policyEnd, setPolicyEnd] = useState('2025-12-31');
  const [jurisdiction, setJurisdiction] = useState(defaultJurisdiction);
  const [creating, setCreating] = useState(false);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const [auditsRes, jurRes] = await Promise.all([
        apiClient.listAudits(),
        apiClient.listJurisdictions().catch(() => null),
      ]);
      setAudits(auditsRes.audits);
      if (jurRes?.jurisdictions?.length) {
        setJurisdictions(jurRes.jurisdictions);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load audits.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  const selectedProfile = jurisdictions.find((j) => j.code === jurisdiction);
  const ncciStates = jurisdictions.filter((j) => j.regime === 'NCCI');
  const independentStates = jurisdictions.filter((j) => j.regime === 'INDEPENDENT_BUREAU');
  const monopolisticStates = jurisdictions.filter((j) => j.regime === 'MONOPOLISTIC_STATE_FUND');

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const res = await apiClient.createAudit({
        name: name.trim() || (mode === 'BILL_RESCUE' ? 'Carrier Audit Bill Rescue' : 'Upcoming Audit Prep'),
        ...(policyStart ? { policy_period_start: policyStart } : {}),
        ...(policyEnd ? { policy_period_end: policyEnd } : {}),
        jurisdiction,
        workflow_mode: mode,
      });
      onSelectAudit(res.auditId);
    } catch (err: any) {
      setError(err?.message || 'Unable to create audit.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="container grid" style={{ gap: 24 }}>
      <div className="card">
        <h1 style={{ margin: '0 0 6px', fontSize: 24 }}>Start a Workers&apos; Comp Audit Review</h1>
        <p className="muted" style={{ marginTop: 0 }}>
          Supports 47 US private-market jurisdictions (36 NCCI + 11 Independent Rating Bureaus) with explicit
          abstention for the 4 monopolistic state funds (ND, OH, WA, WY).
        </p>

        {error && <div className="banner banner-error">{error}</div>}

        <div className="grid grid-2" style={{ marginBottom: 16 }}>
          <button
            type="button"
            className="card-subtle"
            style={{
              textAlign: 'left',
              cursor: 'pointer',
              borderColor: mode === 'BILL_RESCUE' ? 'var(--accent)' : 'var(--border)',
            }}
            onClick={() => setMode('BILL_RESCUE')}
          >
            <div className="space-between">
              <strong>I Received an Audit Bill (Rescue)</strong>
              <span className="badge badge-info">Recommended</span>
            </div>
            <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>
              Reconstruct the carrier&apos;s worksheet, catch duplicate charges, rate mismatches, and prioritize
              missing COIs by dollar impact.
            </p>
          </button>

          <button
            type="button"
            className="card-subtle"
            style={{
              textAlign: 'left',
              cursor: 'pointer',
              borderColor: mode === 'PREP' ? 'var(--accent)' : 'var(--border)',
            }}
            onClick={() => setMode('PREP')}
          >
            <div className="space-between">
              <strong>Preparing for an Upcoming Audit</strong>
              <span className="badge badge-ok">Pre-Audit</span>
            </div>
            <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>
              Upload your QuickBooks CSV/XLSX vendor payments and subcontractor COIs to find gaps before the
              auditor asks.
            </p>
          </button>
        </div>

        <form onSubmit={handleCreate} className="grid grid-4" style={{ alignItems: 'end' }}>
          <div>
            <label className="label" htmlFor="audit-name">
              Audit Name
            </label>
            <input
              id="audit-name"
              className="input"
              placeholder="e.g. 2025 Travelers WC Audit"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="audit-start">
              Policy Start
            </label>
            <input
              id="audit-start"
              type="date"
              className="input"
              value={policyStart}
              onChange={(e) => setPolicyStart(e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="audit-end">
              Policy End
            </label>
            <input
              id="audit-end"
              type="date"
              className="input"
              value={policyEnd}
              onChange={(e) => setPolicyEnd(e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="audit-jurisdiction">
              US State / Jurisdiction
            </label>
            <select
              id="audit-jurisdiction"
              className="select"
              value={jurisdiction}
              onChange={(e) => setJurisdiction(e.target.value)}
            >
              <optgroup label={`NCCI States (${ncciStates.length} — Supported)`}>
                {ncciStates.map((j) => (
                  <option key={j.code} value={j.code}>
                    {j.name} ({j.code}) — NCCI
                  </option>
                ))}
              </optgroup>
              <optgroup label={`Independent Rating Bureau States (${independentStates.length} — Supported)`}>
                {independentStates.map((j) => (
                  <option key={j.code} value={j.code}>
                    {j.name} ({j.code}) — {j.bureauAcronym}
                  </option>
                ))}
              </optgroup>
              <optgroup label={`Monopolistic State Funds (${monopolisticStates.length} — Abstention Only)`}>
                {monopolisticStates.map((j) => (
                  <option key={j.code} value={j.code}>
                    {j.name} ({j.code}) — {j.bureauAcronym} (State Fund Only)
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          {selectedProfile && (
            <div style={{ gridColumn: '1 / -1' }}>
              <div className={`banner ${selectedProfile.supported ? 'banner-warn' : 'banner-error'}`} style={{ marginBottom: 0 }}>
                <div style={{ fontSize: 13 }}>
                  <strong>
                    {selectedProfile.name} ({selectedProfile.bureauAcronym})
                  </strong>{' '}
                  {selectedProfile.supported
                    ? selectedProfile.usesNcciClassCodes
                      ? '• Uses NCCI-aligned class codes.'
                      : `• Uses ${selectedProfile.bureauAcronym} state-specific class codes (enter directly from your declarations page).`
                    : '• Monopolistic state fund — private commercial WC reconstruction abstains cleanly.'}
                  {selectedProfile.caveats?.[0] ? ` ${selectedProfile.caveats[0]}` : ''}
                </div>
              </div>
            </div>
          )}

          <div style={{ gridColumn: '1 / -1' }}>
            <button type="submit" className="btn btn-primary" disabled={creating}>
              {creating ? 'Creating Workspace...' : 'Create Audit Workspace'}
            </button>
          </div>
        </form>
      </div>

      <div className="card">
        <div className="space-between" style={{ marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Your Audits</h2>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>

        {loading ? (
          <p className="muted">Loading audits...</p>
        ) : !audits.length ? (
          <p className="muted">No audits yet. Create one above to upload your ledger and certificates.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Audit</th>
                  <th>Mode</th>
                  <th>State</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {audits.map((audit) => (
                  <tr key={audit.id}>
                    <td>
                      <strong>{audit.name || 'Untitled Audit'}</strong>
                    </td>
                    <td>{audit.workflow_mode === 'BILL_RESCUE' ? 'Bill Rescue' : 'Audit Prep'}</td>
                    <td>{audit.jurisdiction || 'SC'}</td>
                    <td>
                      <span
                        className={`badge ${
                          audit.status === 'COMPLETE'
                            ? 'badge-ok'
                            : audit.status === 'FAILED'
                              ? 'badge-high'
                              : 'badge-warn'
                        }`}
                      >
                        {audit.status}
                      </span>
                    </td>
                    <td className="muted">{audit.created_at?.slice(0, 10) || '—'}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => onSelectAudit(audit.id)}
                      >
                        Open Workspace
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
