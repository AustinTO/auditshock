import React, { useMemo, useRef, useState } from 'react';
import { formatCents } from '../lib/format';
import { type JurisdictionOption } from '../lib/jurisdictions';
import { trackFunnelEvent, type FunnelIntent } from '../lib/funnel';

interface Props {
  jurisdictions: JurisdictionOption[];
  selectedState: string;
  onSelectState: (code: string) => void;
  onStartScan: (intent: FunnelIntent, stateCode: string) => void;
}

const TRADE_PRESETS = [
  { label: 'Roofing (5551)', rate: 12.5 },
  { label: 'Carpentry / Framing (5645)', rate: 9.8 },
  { label: 'Concrete / Masonry (5213)', rate: 7.4 },
  { label: 'Painting (5474)', rate: 6.5 },
  { label: 'Drywall (5445)', rate: 6.0 },
  { label: 'Plumbing (5183)', rate: 4.5 },
  { label: 'Electrical (5190)', rate: 3.5 },
];

export function ExposureCalculator({
  jurisdictions,
  selectedState,
  onSelectState,
  onStartScan,
}: Props) {
  const [uninsuredSpendDollars, setUninsuredSpendDollars] = useState(45000);
  const [ratePer100, setRatePer100] = useState(9.8);
  const [emr, setEmr] = useState(1.0);
  const trackedInteraction = useRef(false);

  const profile = useMemo(
    () => jurisdictions.find((j) => j.code === selectedState) ?? jurisdictions[0]!,
    [jurisdictions, selectedState]
  );

  function markInteracted() {
    if (!trackedInteraction.current) {
      trackedInteraction.current = true;
      trackFunnelEvent('calculator_interacted', {
        workflowMode: 'BILL_RESCUE',
        jurisdiction: selectedState,
      });
    }
  }

  // Exact integer-cent arithmetic matching the backend BigInt engine.
  const spendCents = Math.max(0, Math.round(uninsuredSpendDollars * 100));
  const rateMicros = Math.max(0, Math.round(ratePer100 * 1_000_000));
  const emrMicros = Math.max(0, Math.round(emr * 1_000_000));
  const manualPremiumCents = Math.round((spendCents * rateMicros) / 100_000_000);
  const modifiedPremiumCents = Math.round((manualPremiumCents * emrMicros) / 1_000_000);

  return (
    <div id="calculator" className="card calc-card">
      <div className="space-between" style={{ marginBottom: 12 }}>
        <div>
          <span className="badge badge-warn">INSTANT PLANNING ESTIMATE</span>
          <h2 style={{ margin: '8px 0 4px', fontSize: 20 }}>
            Subcontractor Audit Exposure Calculator
          </h2>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            See what missing or expired subcontractor COIs can add to a workers&apos; comp audit bill before
            uploading a single file.
          </p>
        </div>
      </div>

      <div className="grid" style={{ gap: 14 }}>
        <div>
          <label className="label" htmlFor="calc-state">
            Your Policy State
          </label>
          <select
            id="calc-state"
            className="select"
            value={selectedState}
            onChange={(e) => {
              onSelectState(e.target.value);
              trackFunnelEvent('state_checked', { jurisdiction: e.target.value });
            }}
          >
            {jurisdictions.map((j) => (
              <option key={j.code} value={j.code}>
                {j.name} ({j.code}) — {j.bureauAcronym}
                {!j.supported ? ' [Monopolistic State Fund]' : ''}
              </option>
            ))}
          </select>
        </div>

        <div>
          <div className="space-between">
            <label className="label" htmlFor="calc-spend">
              Uninsured / Missing-COI Subcontractor Spend
            </label>
            <strong className="mono" style={{ color: 'var(--accent)', fontSize: 15 }}>
              {formatCents(spendCents)}
            </strong>
          </div>
          <input
            id="calc-spend"
            type="range"
            min={5000}
            max={250000}
            step={2500}
            value={uninsuredSpendDollars}
            onChange={(e) => {
              markInteracted();
              setUninsuredSpendDollars(Number(e.target.value));
            }}
            style={{ width: '100%', accentColor: 'var(--accent)' }}
          />
          <div className="space-between muted" style={{ fontSize: 12 }}>
            <span>$5,000</span>
            <span>$125,000</span>
            <span>$250,000</span>
          </div>
        </div>

        <div>
          <span className="label">Quick Trade Rate Presets (Illustrative $/100)</span>
          <div className="row" style={{ gap: 6 }}>
            {TRADE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className={`btn btn-sm ${
                  Math.abs(ratePer100 - preset.rate) < 0.01 ? 'btn-primary' : 'btn-secondary'
                }`}
                onClick={() => {
                  markInteracted();
                  setRatePer100(preset.rate);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-2">
          <div>
            <label className="label" htmlFor="calc-rate">
              Policy Rate ($ per $100)
            </label>
            <input
              id="calc-rate"
              type="number"
              className="input mono"
              min={0}
              max={100}
              step={0.1}
              value={ratePer100}
              onChange={(e) => {
                markInteracted();
                setRatePer100(Math.max(0, Number.parseFloat(e.target.value) || 0));
              }}
            />
          </div>
          <div>
            <label className="label" htmlFor="calc-emr">
              Experience Mod (EMR)
            </label>
            <input
              id="calc-emr"
              type="number"
              className="input mono"
              min={0.5}
              max={2.5}
              step={0.05}
              value={emr}
              onChange={(e) => {
                markInteracted();
                setEmr(Math.max(0.5, Number.parseFloat(e.target.value) || 1));
              }}
            />
          </div>
        </div>

        {!profile.supported ? (
          <div className="banner banner-error" style={{ marginBottom: 0 }}>
            <div style={{ fontSize: 13 }}>
              <strong>
                {profile.name} ({profile.bureauAcronym}) is a Monopolistic State Fund:
              </strong>{' '}
              {profile.caveats?.[0] ||
                'Private-market per-$100 commercial WC payroll calculations do not apply in this state.'}
            </div>
          </div>
        ) : (
          <div className="calc-result">
            <div className="space-between">
              <div>
                <div className="label">Hypothetical Audit Bill Exposure</div>
                <div className="calc-number mono">{formatCents(modifiedPremiumCents)}</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div className="muted" style={{ fontSize: 12 }}>
                  Manual premium: <span className="mono">{formatCents(manualPremiumCents)}</span>
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  Jurisdiction: <strong>{profile.name} ({profile.bureauAcronym})</strong>
                </div>
              </div>
            </div>

            {profile.caveats?.[0] && (
              <p className="muted" style={{ margin: '10px 0 0', fontSize: 12, color: '#fde68a' }}>
                <strong>{profile.code} Rule Alert:</strong> {profile.caveats[0]}
              </p>
            )}
          </div>
        )}

        <div className="grid" style={{ gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%', padding: '12px 16px' }}
            onClick={() => {
              trackFunnelEvent('cta_start_scan', {
                workflowMode: 'BILL_RESCUE',
                jurisdiction: selectedState,
              });
              onStartScan('BILL_RESCUE', selectedState);
            }}
          >
            Run Free Scan on Your Actual Ledger &amp; COIs &rarr;
          </button>
          <span className="muted" style={{ fontSize: 12, textAlign: 'center' }}>
            Illustrative planning estimate only — actual carrier audits depend on your policy declarations,
            endorsements, class codes, and verified coverage documents.
          </span>
        </div>
      </div>
    </div>
  );
}
