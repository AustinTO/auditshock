import React, { useEffect, useState } from 'react';
import { apiClient } from '../lib/api';
import { PdfEvidenceViewer } from './PdfEvidenceViewer';

interface Props {
  auditId: string;
  documents: any[];
  pages: any[];
  coverages: any[];
  vendors: any[];
  matches: any[];
  onChanged: () => Promise<void>;
}

export function EvidenceSplitPane({
  auditId,
  documents,
  pages,
  coverages,
  vendors,
  matches,
  onChanged,
}: Props) {
  const reviewableDocs = documents.filter((d) => d.document_type !== 'vendor_ledger');
  const [selectedDocId, setSelectedDocId] = useState<string>(reviewableDocs[0]?.id ?? documents[0]?.id ?? '');
  const [selectedCoverageId, setSelectedCoverageId] = useState<string>('');
  const [vendorId, setVendorId] = useState('');
  const [namedInsured, setNamedInsured] = useState('');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [expirationDate, setExpirationDate] = useState('');
  const [wcSectionPresent, setWcSectionPresent] = useState(true);
  const [wcCoverageIndicated, setWcCoverageIndicated] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedDoc = documents.find((d) => d.id === selectedDocId) ?? reviewableDocs[0] ?? documents[0];
  const docCoverages = coverages.filter((c) => c.source_document_id === selectedDoc?.id);
  const docPages = pages.filter((p) => p.document_id === selectedDoc?.id);
  const activeCoverage =
    docCoverages.find((c) => c.id === selectedCoverageId) ?? docCoverages[0] ?? null;

  useEffect(() => {
    if (!selectedDoc && reviewableDocs[0]) {
      setSelectedDocId(reviewableDocs[0].id);
    }
  }, [documents]);

  useEffect(() => {
    if (activeCoverage) {
      setSelectedCoverageId(activeCoverage.id);
      const existingMatch = matches.find((m) => m.coverage_record_id === activeCoverage.id);
      setVendorId(existingMatch?.vendor_id ?? vendors[0]?.id ?? '');
      setNamedInsured(activeCoverage.named_insured ?? '');
      setEffectiveDate(activeCoverage.effective_date ?? '');
      setExpirationDate(activeCoverage.expiration_date ?? '');
      setWcSectionPresent(activeCoverage.wc_section_present === 1);
      setWcCoverageIndicated(activeCoverage.wc_coverage_indicated === 1);
    } else {
      setSelectedCoverageId('');
      setVendorId(vendors[0]?.id ?? '');
      setNamedInsured('');
      setEffectiveDate('');
      setExpirationDate('');
      setWcSectionPresent(true);
      setWcCoverageIndicated(true);
    }
    setMessage(null);
    setError(null);
  }, [activeCoverage?.id, selectedDoc?.id]);

  let fieldConfidence: Record<string, { confidence?: number | null; pNull?: number | null; needsReview?: boolean }> = {};
  if (activeCoverage?.field_confidence_json) {
    try {
      fieldConfidence = JSON.parse(activeCoverage.field_confidence_json);
    } catch {
      fieldConfidence = {};
    }
  }

  function renderConfidenceBadge(fieldKey: string) {
    const info = fieldConfidence[fieldKey];
    if (!info) return null;
    if (info.needsReview) {
      return <span className="badge badge-warn">Needs Review</span>;
    }
    if (typeof info.confidence === 'number') {
      return <span className="badge badge-ok">{Math.round(info.confidence * 100)}%</span>;
    }
    return null;
  }

  async function handleSubmitCoverage(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDoc) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const payload = {
        vendor_id: vendorId,
        named_insured: namedInsured.trim(),
        effective_date: effectiveDate.trim(),
        expiration_date: expirationDate.trim(),
        wc_section_present: wcSectionPresent,
        wc_coverage_indicated: wcCoverageIndicated,
      };
      if (activeCoverage) {
        await apiClient.confirmCoverage(auditId, activeCoverage.id, payload);
      } else {
        await apiClient.enterDocumentCoverage(auditId, selectedDoc.id, payload);
      }
      setMessage('Coverage record confirmed and linked to vendor.');
      await onChanged();
    } catch (err: any) {
      setError(err?.message || 'Unable to save coverage review.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmNonCoi() {
    if (!selectedDoc) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await apiClient.confirmDocument(auditId, selectedDoc.id);
      setMessage('Document marked reviewed.');
      await onChanged();
    } catch (err: any) {
      setError(err?.message || 'Unable to confirm document.');
    } finally {
      setBusy(false);
    }
  }

  if (!selectedDoc) {
    return (
      <div className="card">
        <p className="muted">Upload PDFs or COI photos to inspect them side-by-side.</p>
      </div>
    );
  }

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="row">
        {documents.map((d) => (
          <button
            key={d.id}
            type="button"
            className={`btn btn-sm ${d.id === selectedDoc.id ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setSelectedDocId(d.id)}
          >
            {d.original_filename} ({d.processing_status})
          </button>
        ))}
      </div>

      <div className="split-pane">
        <div className="card">
          <PdfEvidenceViewer
            auditId={auditId}
            doc={selectedDoc}
            initialPage={activeCoverage?.source_page_number ?? 1}
          />
        </div>

        <div className="card grid" style={{ gap: 14 }}>
          <div className="space-between">
            <div>
              <h3 style={{ margin: 0 }}>Evidence Verification</h3>
              <span className="muted" style={{ fontSize: 13 }}>
                Type: {selectedDoc.document_type} • Status: {selectedDoc.processing_status}
              </span>
            </div>
            {activeCoverage?.extraction_model && (
              <span className="badge badge-info mono">{activeCoverage.extraction_model}</span>
            )}
          </div>

          {selectedDoc.review_error && (
            <div className="banner banner-warn" style={{ marginBottom: 0 }}>
              {selectedDoc.review_error}
            </div>
          )}
          {error && (
            <div className="banner banner-error" style={{ marginBottom: 0 }}>
              {error}
            </div>
          )}
          {message && (
            <div className="banner" style={{ background: 'rgba(52,211,153,0.14)', border: '1px solid rgba(52,211,153,0.4)', marginBottom: 0 }}>
              {message}
            </div>
          )}

          {docPages.length > 0 && (
            <div className="card-subtle">
              <div className="label">Clairic / Clef Page Triage ({docPages.length} page{docPages.length === 1 ? '' : 's'})</div>
              <div className="row">
                {docPages.map((p) => (
                  <span key={p.id} className={`badge ${p.review_error ? 'badge-warn' : 'badge-info'}`}>
                    p.{p.page_number}: {p.page_type}
                  </span>
                ))}
              </div>
            </div>
          )}

          {docCoverages.length > 1 && (
            <div>
              <label className="label">Select Extracted COI Page</label>
              <select
                className="select"
                value={activeCoverage?.id ?? ''}
                onChange={(e) => setSelectedCoverageId(e.target.value)}
              >
                {docCoverages.map((c) => (
                  <option key={c.id} value={c.id}>
                    Page {c.source_page_number ?? 1} — {c.named_insured || 'Unnamed insured'} ({c.review_status})
                  </option>
                ))}
              </select>
            </div>
          )}

          <form onSubmit={handleSubmitCoverage} className="grid" style={{ gap: 12 }}>
            <div>
              <label className="label" htmlFor="cov-vendor">
                Matched Subcontractor Vendor
              </label>
              <select
                id="cov-vendor"
                className="select"
                required
                value={vendorId}
                onChange={(e) => setVendorId(e.target.value)}
              >
                <option value="">Select vendor...</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.canonical_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="space-between">
                <label className="label" htmlFor="cov-insured">
                  Named Insured (Upper-Left Box)
                </label>
                {renderConfidenceBadge('named_insured')}
              </div>
              <input
                id="cov-insured"
                className="input"
                required
                value={namedInsured}
                onChange={(e) => setNamedInsured(e.target.value)}
              />
            </div>

            <div className="grid grid-2">
              <div>
                <div className="space-between">
                  <label className="label" htmlFor="cov-eff">
                    WC Effective Date
                  </label>
                  {renderConfidenceBadge('wc_effective_date')}
                </div>
                <input
                  id="cov-eff"
                  type="date"
                  className="input"
                  required
                  value={effectiveDate}
                  onChange={(e) => setEffectiveDate(e.target.value)}
                />
              </div>
              <div>
                <div className="space-between">
                  <label className="label" htmlFor="cov-exp">
                    WC Expiration Date
                  </label>
                  {renderConfidenceBadge('wc_expiration_date')}
                </div>
                <input
                  id="cov-exp"
                  type="date"
                  className="input"
                  required
                  value={expirationDate}
                  onChange={(e) => setExpirationDate(e.target.value)}
                />
              </div>
            </div>

            <label className="row" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={wcSectionPresent}
                onChange={(e) => setWcSectionPresent(e.target.checked)}
              />
              <span>Workers&apos; Compensation section present</span>
              {renderConfidenceBadge('wc_section_present')}
            </label>

            <label className="row" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={wcCoverageIndicated}
                onChange={(e) => setWcCoverageIndicated(e.target.checked)}
              />
              <span>Workers&apos; Compensation coverage explicitly indicated</span>
              {renderConfidenceBadge('wc_indicated')}
            </label>

            <div className="row">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={busy || !vendorId}
              >
                {busy ? 'Saving...' : activeCoverage ? 'Confirm Extracted COI' : 'Save Manual COI from Source'}
              </button>
              {!activeCoverage && selectedDoc.processing_status === 'NEEDS_REVIEW' && !selectedDoc.review_error && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => void handleConfirmNonCoi()}
                >
                  Mark Non-COI Reviewed
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
