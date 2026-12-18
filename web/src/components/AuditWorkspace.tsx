import React, { useEffect, useState } from 'react';
import { apiClient, ApiError } from '../lib/api';
import { formatCents, formatMicrosUsd, humanizeCode } from '../lib/format';
import { trackFunnelEvent } from '../lib/funnel';
import { FALLBACK_US_JURISDICTIONS } from '../lib/jurisdictions';
import { EvidenceSplitPane } from './EvidenceSplitPane';
import { ImportWizardModal } from './ImportWizardModal';
import { RatesWorksheetPanel } from './RatesWorksheetPanel';
import { ScenarioSimulator } from './ScenarioSimulator';

interface Props {
  auditId: string;
  onBack: () => void;
}

type WorkspaceTab = 'overview' | 'documents' | 'vendors' | 'rates' | 'scenarios';

export function AuditWorkspace({ auditId, onBack }: Props) {
  const [tab, setTab] = useState<WorkspaceTab>('overview');
  const [results, setResults] = useState<any>(null);
  const [forensics, setForensics] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importModalDoc, setImportModalDoc] = useState<{ id: string; filename: string } | null>(null);
  const [selectedMergeIds, setSelectedMergeIds] = useState<string[]>([]);
  const [policyStart, setPolicyStart] = useState('');
  const [policyEnd, setPolicyEnd] = useState('');
  const [jurisdiction, setJurisdiction] = useState('SC');
  const [defaultRate, setDefaultRate] = useState('');

  async function refreshAll() {
    setError(null);
    try {
      const [resData, forenData] = await Promise.all([
        apiClient.getAuditResults(auditId),
        apiClient.getForensics(auditId),
      ]);
      setResults(resData);
      setForensics(forenData);
      setPolicyStart(resData.audit.policy_period_start ?? '');
      setPolicyEnd(resData.audit.policy_period_end ?? '');
      setJurisdiction(resData.audit.jurisdiction ?? 'SC');
      setDefaultRate(
        resData.audit.wc_rate_micros_per_100 != null
          ? (resData.audit.wc_rate_micros_per_100 / 1_000_000).toFixed(2)
          : ''
      );
    } catch (err: any) {
      setError(err?.message || 'Unable to load audit workspace.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const checkoutState = params.get('checkout');
    if (checkoutState === 'success') {
      setNotice('Payment received! Your Audit Rescue Evidence Packet unlock will activate momentarily.');
      params.delete('checkout');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
    } else if (checkoutState === 'cancelled') {
      setError('Checkout cancelled. Your uploaded documents remain freely accessible.');
      params.delete('checkout');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
    }
    void refreshAll();
  }, [auditId]);

  useEffect(() => {
    if (results?.audit?.status !== 'PROCESSING') return;
    const timer = window.setTimeout(() => void refreshAll(), 2500);
    return () => window.clearTimeout(timer);
  }, [results?.audit?.status]);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      let lastLedger: { id: string; filename: string } | null = null;
      for (const file of files) {
        const res = await apiClient.uploadDocument(auditId, file);
        if (/\.(csv|xlsx)$/i.test(file.name)) {
          lastLedger = { id: res.docId, filename: file.name };
        }
      }
      await refreshAll();
      if (lastLedger) {
        setImportModalDoc(lastLedger);
      } else {
        setNotice(`Uploaded ${files.length} file(s). Run analysis to triage pages with Cloudflare Workers AI.`);
      }
    } catch (err: any) {
      setError(err?.message || 'Upload failed.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  async function handleAnalyze() {
    setAnalyzing(true);
    setError(null);
    setNotice(null);
    try {
      await apiClient.analyzeAudit(auditId);
      await refreshAll();
    } catch (err: any) {
      setError(err?.message || 'Unable to start analysis.');
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleSavePolicyAssumptions(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const rateNum = Number.parseFloat(defaultRate);
      if (!Number.isFinite(rateNum) || rateNum < 0) {
        setError('Enter a valid non-negative default rate per $100.');
        return;
      }
      await apiClient.updateAudit(auditId, {
        jurisdiction,
        policy_period_start: policyStart,
        policy_period_end: policyEnd,
        exposure_basis: 'FULL_VENDOR_PAYMENTS',
        wc_rate_micros_per_100: Math.round(rateNum * 1_000_000),
        assumptions_confirmed: true,
      });
      setNotice('Jurisdiction, policy period, and default screening rate confirmed.');
      await refreshAll();
    } catch (err: any) {
      setError(err?.message || 'Unable to update policy settings.');
    }
  }

  async function handleBulkConfirmVendorWorkDates(vendorId: string, vendorName: string) {
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.bulkWorkDates(auditId, {
        vendor_id: vendorId,
        use_payment_date_as_work_date: true,
      });
      setNotice(`Confirmed work dates for ${res.updated_count} payment(s) under ${vendorName}.`);
      await refreshAll();
    } catch (err: any) {
      setError(err?.message || 'Unable to bulk-confirm work dates.');
    }
  }

  async function handleMergeSelected() {
    if (selectedMergeIds.length < 2) return;
    const [target, ...sources] = selectedMergeIds;
    setError(null);
    try {
      await apiClient.mergeVendors(auditId, target!, sources);
      setSelectedMergeIds([]);
      setNotice(`Merged ${sources.length} vendor alias(es) cleanly (reversible anytime).`);
      await refreshAll();
    } catch (err: any) {
      setError(err?.message || 'Unable to merge vendors.');
    }
  }

  async function handleSplitAlias(aliasId: string) {
    setError(null);
    try {
      await apiClient.splitVendorAlias(auditId, aliasId);
      setNotice('Alias split back into its own vendor.');
      await refreshAll();
    } catch (err: any) {
      setError(err?.message || 'Unable to split alias.');
    }
  }

  async function handleExportPacket() {
    setExporting(true);
    setError(null);
    try {
      const bytes = await apiClient.downloadExportPacket(auditId);
      const blob = new Blob([bytes], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(results?.audit?.name || 'auditshock').replace(/[^a-zA-Z0-9_-]+/g, '-')}-evidence-packet.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 402) {
        setError('Unlock Audit Rescue ($99 one-time) to download the indexed Evidence Packet ZIP.');
      } else {
        setError(err?.message || 'Unable to export evidence packet.');
      }
    } finally {
      setExporting(false);
    }
  }

  async function handleUpgrade() {
    setError(null);
    trackFunnelEvent('checkout_clicked', {
      workflowMode: results?.audit?.workflow_mode === 'PREP' ? 'PREP' : 'BILL_RESCUE',
      jurisdiction: results?.audit?.jurisdiction || 'SC',
    });
    try {
      const session = await apiClient.startCheckout(auditId);
      window.location.href = session.checkoutUrl;
    } catch (err: any) {
      setError(err?.message || 'Stripe checkout is not enabled on this server yet.');
    }
  }

  async function handleDeleteAudit() {
    const confirmed = window.confirm(
      'Permanently delete this audit and queue all uploaded R2 documents for deletion? This cannot be undone.'
    );
    if (!confirmed) return;
    setDeleting(true);
    setError(null);
    try {
      await apiClient.deleteAudit(auditId);
      onBack();
    } catch (err: any) {
      setError(err?.message || 'Unable to delete audit.');
      setDeleting(false);
    }
  }

  if (loading || !results) {
    return (
      <div className="container">
        <p className="muted">Loading AuditShock workspace...</p>
      </div>
    );
  }

  const { audit, summary, ai_usage: aiUsage, vendors, aliases, payments, documents, pages, coverages, matches } = results;
  const entitlement = forensics?.entitlement ?? results.entitlement;
  const report = forensics?.report;
  const jurisdictionProfile = forensics?.jurisdiction_profile ?? report?.jurisdictionProfile;
  const reconstruction = report?.reconstruction;
  const ledgerDocs = documents.filter((d: any) => /\.(csv|xlsx)$/i.test(d.original_filename || ''));

  return (
    <div className="container grid" style={{ gap: 18 }}>
      <div className="space-between">
        <div className="row">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
            &larr; Audits
          </button>
          <div>
            <h1 style={{ margin: 0, fontSize: 22 }}>{audit.name || 'Workers Comp Audit'}</h1>
            <div className="row" style={{ marginTop: 4, fontSize: 13 }}>
              <span className={`badge ${jurisdictionProfile?.supported === false ? 'badge-high' : 'badge-info'}`}>
                {jurisdictionProfile
                  ? `${jurisdictionProfile.name} (${jurisdictionProfile.bureauAcronym})`
                  : audit.jurisdiction || 'SC'}
              </span>
              <span className="badge badge-warn">{audit.status}</span>
              <span className="muted">
                Workers AI Cost: <span className="mono">{formatMicrosUsd(aiUsage?.total_cost_micros)}</span> (
                {aiUsage?.total_passes ?? 0} passes)
              </span>
            </div>
          </div>
        </div>

        <div className="row">
          <label className="btn btn-secondary" style={{ cursor: uploading ? 'wait' : 'pointer' }}>
            {uploading ? 'Uploading...' : '+ Upload CSV / XLSX / PDF'}
            <input
              type="file"
              multiple
              accept=".csv,.xlsx,.pdf,.png,.jpg,.jpeg,.webp,.txt,.md"
              style={{ display: 'none' }}
              disabled={uploading}
              onChange={(e) => void handleFileUpload(e)}
            />
          </label>
          <button
            type="button"
            className="btn btn-primary"
            disabled={analyzing || audit.status === 'PROCESSING'}
            onClick={() => void handleAnalyze()}
          >
            {audit.status === 'PROCESSING' || analyzing ? 'Analyzing...' : 'Run Analysis'}
          </button>
          {entitlement?.canExportPacket ? (
            <button
              type="button"
              className="btn btn-purple"
              disabled={exporting}
              onClick={() => void handleExportPacket()}
            >
              {exporting ? 'Building ZIP...' : 'Export Evidence Packet (ZIP)'}
            </button>
          ) : (
            <button type="button" className="btn btn-purple" onClick={() => void handleUpgrade()}>
              Unlock Audit Rescue ($99)
            </button>
          )}
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={deleting || audit.status === 'PROCESSING'}
            onClick={() => void handleDeleteAudit()}
          >
            {deleting ? 'Deleting...' : 'Delete'}
          </button>
        </div>
      </div>

      {jurisdictionProfile?.caveats?.length > 0 && (
        <div className={`banner ${jurisdictionProfile.supported ? 'banner-warn' : 'banner-error'}`}>
          <div style={{ fontSize: 13 }}>
            <strong>{jurisdictionProfile.name} ({jurisdictionProfile.bureauAcronym}) Notice:</strong>{' '}
            {jurisdictionProfile.caveats.join(' ')}
          </div>
        </div>
      )}

      {results.findings_stale && (
        <div className="banner banner-warn">
          <span>Inputs changed since your last analysis run. Refresh analysis to update verified findings.</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleAnalyze()}>
            Refresh Findings
          </button>
        </div>
      )}

      {error && <div className="banner banner-error">{error}</div>}
      {notice && (
        <div className="banner" style={{ background: 'rgba(52,211,153,0.14)', border: '1px solid rgba(52,211,153,0.4)' }}>
          {notice}
        </div>
      )}

      <div className="grid grid-4">
        <div className="card">
          <div className="space-between">
            <span className="label">Preliminary Screening</span>
            <span className="badge badge-warn">UNVERIFIED PROXY</span>
          </div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 6 }}>
            {formatCents(summary?.preliminary_exposure_cents)}
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            Est. manual premium: {formatCents(summary?.preliminary_premium_cents)}
          </div>
        </div>

        <div className="card">
          <div className="space-between">
            <span className="label">Verified Dispute-Ready</span>
            <span className="badge badge-ok">VERIFIED EVIDENCE</span>
          </div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 6 }}>
            {formatCents(summary?.verified_exposure_cents)}
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            {summary?.unverified_payment_count ?? 0} payment(s) need work dates •{' '}
            {summary?.pending_review_documents ?? 0} doc(s) pending
          </div>
        </div>

        <div className="card">
          <span className="label">Carrier Billed (Worksheet)</span>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 6 }}>
            {formatCents(reconstruction?.carrierBilledPremiumCents)}
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            Exposure billed: {formatCents(reconstruction?.carrierBilledExposureCents)}
          </div>
        </div>

        <div className="card">
          <span className="label">Reconstructed Premium</span>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 6, color: 'var(--accent)' }}>
            {formatCents(reconstruction?.reconstructedLedgerWaterfall?.finalPremiumCents)}
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            {humanizeCode(reconstruction?.reconstructedLedgerWaterfall?.modifierStatus)}
          </div>
        </div>
      </div>

      <div className="tabs" role="tablist">
        {(
          [
            ['overview', `Overview & Recovery Queue (${report?.rankedRecoveryActions?.length ?? 0})`],
            ['documents', `Split-Pane Evidence Review (${documents.length})`],
            ['vendors', `Vendors, Aliases & Work Dates (${vendors.length})`],
            ['rates', `Rates & Carrier Worksheet (${forensics?.carrier_lines?.length ?? 0})`],
            ['scenarios', 'What-If Simulator'],
          ] as Array<[WorkspaceTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`tab ${tab === key ? 'active' : ''}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid" style={{ gap: 18 }}>
          <form onSubmit={handleSavePolicyAssumptions} className="card grid grid-4" style={{ alignItems: 'end' }}>
            <div>
              <label className="label">State / Jurisdiction</label>
              <select className="select" value={jurisdiction} onChange={(e) => setJurisdiction(e.target.value)}>
                {FALLBACK_US_JURISDICTIONS.map((j) => (
                  <option key={j.code} value={j.code}>
                    {j.name} ({j.code}) — {j.bureauAcronym}
                    {!j.supported ? ' [State Fund]' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Policy Start</label>
              <input className="input" type="date" value={policyStart} onChange={(e) => setPolicyStart(e.target.value)} required />
            </div>
            <div>
              <label className="label">Policy End</label>
              <input className="input" type="date" value={policyEnd} onChange={(e) => setPolicyEnd(e.target.value)} required />
            </div>
            <div>
              <label className="label">Fallback Screening Rate ($/$100)</label>
              <input
                className="input mono"
                type="number"
                step="0.01"
                placeholder="5.00"
                value={defaultRate}
                onChange={(e) => setDefaultRate(e.target.value)}
                required
              />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <button type="submit" className="btn btn-primary">
                Confirm Jurisdiction, Policy Period &amp; Rate
              </button>
            </div>
          </form>

          {ledgerDocs.length > 0 && (
            <div className="card-subtle space-between">
              <div>
                <div className="label">Uploaded Vendor Ledgers</div>
                <span className="muted" style={{ fontSize: 13 }}>
                  Re-open column mapping or inspect skipped summary/TOTAL rows anytime.
                </span>
              </div>
              <div className="row">
                {ledgerDocs.map((doc: any) => (
                  <button
                    key={doc.id}
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setImportModalDoc({ id: doc.id, filename: doc.original_filename })}
                  >
                    Map / Preview: {doc.original_filename}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="card grid" style={{ gap: 12 }}>
            <div className="space-between">
              <h2 style={{ margin: 0, fontSize: 18 }}>Ranked Recovery Actions</h2>
              <span className="muted" style={{ fontSize: 13 }}>
                Rule: {report?.ruleStatus?.primaryRuleId ?? 'UNSUPPORTED_RULE_NEEDS_REVIEW'}
              </span>
            </div>

            {!report?.rankedRecoveryActions?.length ? (
              <p className="muted">
                No quantified discrepancies yet. Upload a ledger/worksheet and confirm a rate to rank actions by
                dollar impact.
              </p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Priority Finding</th>
                      <th>Tier</th>
                      <th>Est. Impact</th>
                      <th>Recommended Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.rankedRecoveryActions.map((f: any) => (
                      <tr key={f.id}>
                        <td>
                          <strong>{f.title}</strong>
                          <div className="muted mono" style={{ fontSize: 12 }}>
                            {f.category} • {f.rule_id}
                          </div>
                        </td>
                        <td>
                          <span className={`badge ${f.tier === 'VERIFIED' ? 'badge-ok' : 'badge-warn'}`}>
                            {f.tier}
                          </span>
                        </td>
                        <td className="mono" style={{ fontWeight: 700, color: 'var(--accent)' }}>
                          {formatCents(f.impact_cents)}
                        </td>
                        <td>{f.next_action}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {report?.unknownImpactActions?.length > 0 && (
              <div className="card-subtle">
                <div className="label">Needs Rate, Work Dates, or State Review to Quantify</div>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 14 }}>
                  {report.unknownImpactActions.map((f: any) => (
                    <li key={f.id}>
                      <strong>{f.title}</strong> — {f.next_action}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <p className="muted" style={{ margin: 0, fontSize: 12 }}>
              {report?.ruleStatus?.limitationsNotice}
            </p>
          </div>
        </div>
      )}

      {tab === 'documents' && (
        <EvidenceSplitPane
          auditId={auditId}
          documents={documents}
          pages={pages}
          coverages={coverages}
          vendors={vendors}
          matches={matches}
          onChanged={refreshAll}
        />
      )}

      {tab === 'vendors' && (
        <div className="card grid" style={{ gap: 14 }}>
          <div className="space-between">
            <div>
              <h2 style={{ margin: 0, fontSize: 18 }}>Subcontractors, Reversible Aliases &amp; Bulk Work Dates</h2>
              <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                Select 2+ duplicate vendors to merge aliases, split any alias back out, or confirm work dates in bulk.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={selectedMergeIds.length < 2}
              onClick={() => void handleMergeSelected()}
            >
              Merge {selectedMergeIds.length} Selected Into First
            </button>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style={{ width: 42 }}>Sel</th>
                  <th>Vendor &amp; Aliases</th>
                  <th>Payments</th>
                  <th>Total Paid</th>
                  <th>Work Dates Confirmed</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {vendors.map((vendor: any) => {
                  const vPayments = payments.filter((p: any) => p.vendor_id === vendor.id);
                  const totalCents = vPayments.reduce((sum: number, p: any) => sum + Number(p.amount_cents || 0), 0);
                  const confirmedCount = vPayments.filter((p: any) => p.work_start_date && p.work_end_date).length;
                  const vAliases = aliases.filter((a: any) => a.vendor_id === vendor.id);
                  const checked = selectedMergeIds.includes(vendor.id);

                  return (
                    <tr key={vendor.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedMergeIds(
                              checked
                                ? selectedMergeIds.filter((id) => id !== vendor.id)
                                : [...selectedMergeIds, vendor.id]
                            )
                          }
                        />
                      </td>
                      <td>
                        <strong>{vendor.canonical_name}</strong>
                        <div className="row" style={{ marginTop: 4 }}>
                          {vAliases.map((alias: any) => (
                            <span key={alias.id} className="badge badge-info">
                              {alias.raw_name}
                              {vAliases.length > 1 && (
                                <button
                                  type="button"
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    color: 'inherit',
                                    cursor: 'pointer',
                                    padding: '0 0 0 4px',
                                    fontWeight: 700,
                                  }}
                                  title="Split alias into separate vendor"
                                  onClick={() => void handleSplitAlias(alias.id)}
                                >
                                  &times;
                                </button>
                              )}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>{vPayments.length}</td>
                      <td className="mono">{formatCents(totalCents)}</td>
                      <td>
                        <span className={`badge ${confirmedCount === vPayments.length ? 'badge-ok' : 'badge-warn'}`}>
                          {confirmedCount} / {vPayments.length}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={confirmedCount === vPayments.length}
                          onClick={() => void handleBulkConfirmVendorWorkDates(vendor.id, vendor.canonical_name)}
                        >
                          Bulk Confirm Work = Paid Date
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {!vendors.length && (
                  <tr>
                    <td colSpan={6} className="muted">
                      No vendors yet. Upload a CSV or XLSX vendor payment ledger to begin.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'rates' && (
        <RatesWorksheetPanel
          auditId={auditId}
          vendors={vendors}
          initialRates={forensics?.class_rates ?? []}
          initialModifiers={forensics?.modifiers ?? []}
          initialCarrierLines={forensics?.carrier_lines ?? []}
          onSaved={refreshAll}
        />
      )}

      {tab === 'scenarios' && (
        <ScenarioSimulator
          auditId={auditId}
          vendors={vendors}
          carrierLines={forensics?.carrier_lines ?? []}
        />
      )}

      {importModalDoc && (
        <ImportWizardModal
          auditId={auditId}
          documentId={importModalDoc.id}
          filename={importModalDoc.filename}
          onClose={() => setImportModalDoc(null)}
          onCommitted={refreshAll}
        />
      )}
    </div>
  );
}
