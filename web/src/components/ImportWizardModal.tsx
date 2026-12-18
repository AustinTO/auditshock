import React, { useEffect, useState } from 'react';
import { apiClient } from '../lib/api';
import { formatCents } from '../lib/format';

interface Props {
  auditId: string;
  documentId: string;
  filename: string;
  onClose: () => void;
  onCommitted: () => Promise<void>;
}

export function ImportWizardModal({ auditId, documentId, filename, onClose, onCommitted }: Props) {
  const [preview, setPreview] = useState<any>(null);
  const [sheetName, setSheetName] = useState<string>('');
  const [vendorCol, setVendorCol] = useState<string>('');
  const [amountCol, setAmountCol] = useState<string>('');
  const [dateCol, setDateCol] = useState<string>('');
  const [memoCol, setMemoCol] = useState<string>('');
  const [classCodeCol, setClassCodeCol] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runPreview(override?: { sheet_name?: string; mapping?: Record<string, unknown> }) {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.previewImport(auditId, {
        document_id: documentId,
        ...override,
      });
      setPreview(res);
      setSheetName(res.sheetName || '');
      setVendorCol(res.mapping?.vendor || '');
      setAmountCol(res.mapping?.amount || '');
      setDateCol(res.mapping?.date || '');
      setMemoCol(res.mapping?.memo || '');
      setClassCodeCol(res.mapping?.classCode || '');
    } catch (err: any) {
      setError(err?.message || 'Unable to preview ledger.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void runPreview();
  }, [auditId, documentId]);

  function currentMapping() {
    return {
      ...(vendorCol ? { vendor: vendorCol } : {}),
      ...(amountCol ? { amount: amountCol } : {}),
      ...(dateCol ? { date: dateCol } : {}),
      ...(memoCol ? { memo: memoCol } : {}),
      ...(classCodeCol ? { classCode: classCodeCol } : {}),
    };
  }

  async function handleCommit() {
    setCommitting(true);
    setError(null);
    try {
      await apiClient.commitImport(auditId, {
        document_id: documentId,
        ...(sheetName ? { sheet_name: sheetName } : {}),
        mapping: currentMapping(),
      });
      await onCommitted();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unable to commit ledger import.');
    } finally {
      setCommitting(false);
    }
  }

  const headers: string[] = preview?.headers ?? [];

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Ledger Import Mapping Preview">
      <div className="modal-panel grid" style={{ gap: 16 }}>
        <div className="space-between">
          <div>
            <h2 style={{ margin: 0, fontSize: 20 }}>Ledger Import Preview — {filename}</h2>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Verify exact integer-cent totals and skipped summary/TOTAL rows before committing.
            </p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        {error && <div className="banner banner-error">{error}</div>}
        {loading && <p className="muted">Inspecting spreadsheet columns and totals...</p>}

        {!loading && preview && (
          <>
            <div className="grid grid-4">
              <div className="card-subtle">
                <div className="label">Parsed Rows</div>
                <strong style={{ fontSize: 20 }}>{preview.summary.parsedCount}</strong>
              </div>
              <div className="card-subtle">
                <div className="label">Exact Ledger Total</div>
                <strong style={{ fontSize: 20, color: 'var(--accent)' }}>
                  {formatCents(preview.summary.totalCents)}
                </strong>
              </div>
              <div className="card-subtle">
                <div className="label">Skipped Footers / Blanks</div>
                <strong style={{ fontSize: 20 }}>{preview.summary.skippedCount}</strong>
              </div>
              <div className="card-subtle">
                <div className="label">Rejected Rows</div>
                <strong
                  style={{
                    fontSize: 20,
                    color: preview.summary.rejectedCount > 0 ? 'var(--red)' : 'var(--green)',
                  }}
                >
                  {preview.summary.rejectedCount}
                </strong>
              </div>
            </div>

            <div className="grid grid-4">
              {preview.sheetNames?.length > 1 && (
                <div>
                  <label className="label">Worksheet Tab</label>
                  <select
                    className="select"
                    value={sheetName}
                    onChange={(e) => {
                      const next = e.target.value;
                      setSheetName(next);
                      void runPreview({ sheet_name: next });
                    }}
                  >
                    {preview.sheetNames.map((name: string) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="label">Vendor Column</label>
                <select className="select" value={vendorCol} onChange={(e) => setVendorCol(e.target.value)}>
                  {headers.map((h) => (
                    <option key={h} value={h.toLowerCase()}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">Amount Column</label>
                <select className="select" value={amountCol} onChange={(e) => setAmountCol(e.target.value)}>
                  {headers.map((h) => (
                    <option key={h} value={h.toLowerCase()}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">Payment Date Column</label>
                <select className="select" value={dateCol} onChange={(e) => setDateCol(e.target.value)}>
                  <option value="">(None)</option>
                  {headers.map((h) => (
                    <option key={h} value={h.toLowerCase()}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">Class Code Column</label>
                <select className="select" value={classCodeCol} onChange={(e) => setClassCodeCol(e.target.value)}>
                  <option value="">(None)</option>
                  {headers.map((h) => (
                    <option key={h} value={h.toLowerCase()}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ alignSelf: 'end' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() =>
                    void runPreview({
                      ...(sheetName ? { sheet_name: sheetName } : {}),
                      mapping: currentMapping(),
                    })
                  }
                >
                  Re-Preview Mapping
                </button>
              </div>
            </div>

            {preview.rejectedRows?.length > 0 && (
              <div className="card-subtle" style={{ borderColor: 'var(--red)' }}>
                <div className="label" style={{ color: 'var(--red)' }}>
                  Rejected Rows (Fix in source before importing)
                </div>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
                  {preview.rejectedRows.slice(0, 10).map((r: any) => (
                    <li key={r.rowNumber}>{r.error}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Vendor</th>
                    <th>Payment Date</th>
                    <th>Amount</th>
                    <th>Class</th>
                    <th>Memo</th>
                  </tr>
                </thead>
                <tbody>
                  {(preview.sampleRows ?? []).map((r: any) => (
                    <tr key={r.rowNumber}>
                      <td className="muted">{r.rowNumber}</td>
                      <td>{r.vendorName}</td>
                      <td className="mono">{r.paymentDate || '—'}</td>
                      <td className="mono">{formatCents(r.amountCents)}</td>
                      <td className="mono">{r.classCode || '—'}</td>
                      <td className="muted">{r.memo || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-between">
              <span className="muted" style={{ fontSize: 13 }}>
                Payment dates are stored separately and never silently treated as confirmed work dates.
              </span>
              <div className="row">
                <button type="button" className="btn btn-secondary" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={committing || preview.summary.rejectedCount > 0 || preview.summary.parsedCount === 0}
                  onClick={() => void handleCommit()}
                >
                  {committing ? 'Importing...' : `Commit ${preview.summary.parsedCount} Payments`}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
