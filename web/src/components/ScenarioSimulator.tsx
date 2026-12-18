import React, { useState } from 'react';
import { apiClient } from '../lib/api';
import { formatCents } from '../lib/format';

interface Props {
  auditId: string;
  vendors: any[];
  carrierLines: any[];
}

export function ScenarioSimulator({ auditId, vendors, carrierLines }: Props) {
  const [coveredVendors, setCoveredVendors] = useState<string[]>([]);
  const [removedLines, setRemovedLines] = useState<string[]>([]);
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggle(list: string[], id: string, setter: (next: string[]) => void) {
    setter(list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);
  }

  async function handleSimulate() {
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient.evaluateScenario(auditId, {
        assumed_covered_vendor_ids: coveredVendors,
        removed_carrier_line_ids: removedLines,
      });
      setResult(res);
    } catch (err: any) {
      setError(err?.message || 'Unable to run scenario simulation.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="card grid" style={{ gap: 14 }}>
        <div className="space-between">
          <div>
            <h3 style={{ margin: 0 }}>Non-Overlap What-If Recovery Simulator</h3>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Model hypothetical COI recoveries or carrier line removals without altering your source records. Totals
              recompute directly from the underlying ledger so overlapping adjustments are never double-counted.
            </p>
          </div>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void handleSimulate()}>
            {busy ? 'Simulating...' : 'Run Hypothetical Scenario'}
          </button>
        </div>

        {error && <div className="banner banner-error">{error}</div>}

        <div className="grid grid-2">
          <div className="card-subtle">
            <div className="label">Assume Valid WC COI Obtained For:</div>
            <div className="grid" style={{ gap: 6, marginTop: 8 }}>
              {vendors.map((v) => (
                <label key={v.id} className="row" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={coveredVendors.includes(v.id)}
                    onChange={() => toggle(coveredVendors, v.id, setCoveredVendors)}
                  />
                  <span>{v.canonical_name}</span>
                </label>
              ))}
              {!vendors.length && <span className="muted">No vendors imported yet.</span>}
            </div>
          </div>

          <div className="card-subtle">
            <div className="label">Assume Carrier Removes Charge Line:</div>
            <div className="grid" style={{ gap: 6, marginTop: 8 }}>
              {carrierLines.map((l) => (
                <label key={l.id} className="row" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={removedLines.includes(l.id)}
                    onChange={() => toggle(removedLines, l.id, setRemovedLines)}
                  />
                  <span>
                    {l.raw_label} ({formatCents(l.billed_exposure_cents)} exposure)
                  </span>
                </label>
              ))}
              {!carrierLines.length && <span className="muted">No carrier worksheet lines entered yet.</span>}
            </div>
          </div>
        </div>

        {result && (
          <div className="grid grid-4">
            <div className="card-subtle">
              <div className="label">Baseline Ledger Premium</div>
              <strong style={{ fontSize: 20 }}>{formatCents(result.baselineLedgerPremiumCents)}</strong>
            </div>
            <div className="card-subtle">
              <div className="label">Hypothetical Ledger Delta</div>
              <strong style={{ fontSize: 20, color: 'var(--green)' }}>
                -{formatCents(result.ledgerPremiumDeltaCents)}
              </strong>
            </div>
            <div className="card-subtle">
              <div className="label">Baseline Carrier Premium</div>
              <strong style={{ fontSize: 20 }}>{formatCents(result.baselineCarrierPremiumCents)}</strong>
            </div>
            <div className="card-subtle">
              <div className="label">Hypothetical Carrier Delta</div>
              <strong style={{ fontSize: 20, color: 'var(--accent)' }}>
                -{formatCents(result.carrierPremiumDeltaCents)}
              </strong>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
