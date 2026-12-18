import React, { useEffect, useMemo, useState } from 'react';
import { apiClient } from '../lib/api';
import { FALLBACK_US_JURISDICTIONS, type JurisdictionOption } from '../lib/jurisdictions';
import { trackFunnelEvent, type FunnelIntent } from '../lib/funnel';
import { ExposureCalculator } from './ExposureCalculator';

interface Props {
  initialIntent: FunnelIntent;
  initialState: string;
  onEnterWorkspace: (intent: FunnelIntent, stateCode: string) => void;
}

const FAQS = [
  {
    q: 'Does AuditShock guarantee my carrier will reduce my audit bill?',
    a: 'No. No honest software can guarantee a carrier’s final underwriting decision. AuditShock gives you exact arithmetic reconstruction, flags verifiable discrepancies (duplicates, rate mismatches, out-of-period charges, coverage date gaps), and compiles an indexed evidence packet for your broker or auditor.',
  },
  {
    q: 'What file formats can I upload from QuickBooks or my bookkeeper?',
    a: 'Upload QuickBooks CSV or Excel (.xlsx) vendor payment exports directly — AuditShock auto-detects headers beneath report banners, handles US MM/DD/YYYY dates and accounting credits like ($450.00), and skips TOTAL footer rows with an exact cent preview before importing. You can also upload multi-page COI PDFs, carrier audit worksheets, and phone photos.',
  },
  {
    q: 'Why does AuditShock flag New York ACORD 25 certificates differently?',
    a: 'In New York (NYCIRB), an ACORD 25 certificate is not accepted as statutory proof of workers’ compensation coverage. Carriers and the NY Workers’ Compensation Board require Form C-105.2, U-26.3 (NYSIF), SI-12, or a CE-200 exemption. AuditShock automatically surfaces state-specific proof rules across all 47 supported private-market jurisdictions.',
  },
  {
    q: 'Why are North Dakota, Ohio, Washington, and Wyoming marked State Fund Only?',
    a: 'Those four states operate monopolistic state workers’ compensation funds (WSI, BWC, L&I, DWS) with fundamentally different rating structures — for example, Washington L&I rates by worker hours rather than $100 of payroll. Rather than producing misleading numbers, AuditShock explicitly abstains and directs you to your state fund.',
  },
  {
    q: 'What happens to my uploaded financial ledgers and subcontractor PDFs?',
    a: 'Files are stored in private Cloudflare R2 storage scoped strictly to your account. All document triage and extraction runs 100% on Cloudflare-hosted Workers AI models with Zero Data Retention — your documents are never sent to external LLM APIs or used to train models. You can download your original files anytime or delete an entire audit (including queued R2 object deletion) in one click.',
  },
  {
    q: 'Why is Audit Rescue $99 one-time instead of a monthly subscription?',
    a: 'When you are staring at a $12,000 surprise audit bill with a 15-day response deadline, you do not want another $149/month COI compliance SaaS contract. You pay $99 once for the audit you need to rescue, export your broker-ready ZIP packet, and owe nothing ongoing.',
  },
];

export function FunnelLanding({ initialIntent, initialState, onEnterWorkspace }: Props) {
  const [jurisdictions, setJurisdictions] = useState<JurisdictionOption[]>(FALLBACK_US_JURISDICTIONS);
  const [selectedState, setSelectedState] = useState(initialState);
  const [stateSearch, setStateSearch] = useState('');
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  useEffect(() => {
    trackFunnelEvent('landing_view', {
      workflowMode: initialIntent,
      jurisdiction: initialState,
    });
    void apiClient
      .listJurisdictions()
      .then((res) => {
        if (res?.jurisdictions?.length) setJurisdictions(res.jurisdictions);
      })
      .catch(() => {
        // Keep bundled 51-state fallback catalog.
      });
  }, [initialIntent, initialState]);

  const activeProfile = useMemo(
    () => jurisdictions.find((j) => j.code === selectedState) ?? jurisdictions[0]!,
    [jurisdictions, selectedState]
  );

  const filteredStates = useMemo(() => {
    const q = stateSearch.trim().toLowerCase();
    if (!q) return jurisdictions;
    return jurisdictions.filter(
      (j) =>
        j.name.toLowerCase().includes(q) ||
        j.code.toLowerCase().includes(q) ||
        j.bureauAcronym.toLowerCase().includes(q)
    );
  }, [jurisdictions, stateSearch]);

  function launch(intent: FunnelIntent) {
    trackFunnelEvent(intent === 'BILL_RESCUE' ? 'cta_bill_rescue' : 'cta_start_scan', {
      workflowMode: intent,
      jurisdiction: selectedState,
    });
    onEnterWorkspace(intent, selectedState);
  }

  return (
    <div className="funnel-page">
      {/* HERO */}
      <section className="hero-section">
        <div className="container hero-grid">
          <div className="grid" style={{ gap: 18, alignContent: 'start' }}>
            <div className="row">
              <span className="badge badge-info">47 US Private-Market States</span>
              <span className="badge badge-ok">100% Cloudflare Workers AI (Zero Data Retention)</span>
            </div>

            <h1 className="hero-title">
              {initialIntent === 'PREP'
                ? 'Find workers’ comp audit gaps before the auditor asks.'
                : 'Hit with a surprise workers’ comp audit bill? Audit the auditor first.'}
            </h1>

            <p className="hero-subtitle">
              Upload your QuickBooks CSV/XLSX vendor ledger, subcontractor COIs, and carrier audit worksheet.
              AuditShock reconstructs every dollar with deterministic integer-cent math, ranks your highest-impact
              fixes, and exports a clean, broker-ready evidence packet.
            </p>

            <div className="row" style={{ gap: 12 }}>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => launch('BILL_RESCUE')}
              >
                Start Free Audit Scan &rarr;
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-lg"
                onClick={() => launch('PREP')}
              >
                Prepare for Upcoming Audit
              </button>
            </div>

            <div className="trust-strip">
              <div>
                <strong>No credit card to scan</strong>
                <span className="muted">See preliminary exposure in ~2 min</span>
              </div>
              <div>
                <strong>$99 one-time rescue</strong>
                <span className="muted">Zero recurring SaaS lock-in</span>
              </div>
              <div>
                <strong>Zero AI math</strong>
                <span className="muted">100% deterministic BigInt cents</span>
              </div>
            </div>
          </div>

          <ExposureCalculator
            jurisdictions={jurisdictions}
            selectedState={selectedState}
            onSelectState={setSelectedState}
            onStartScan={(intent, code) => onEnterWorkspace(intent, code)}
          />
        </div>
      </section>

      {/* WHAT WE CATCH */}
      <section id="features" className="funnel-section">
        <div className="container grid" style={{ gap: 24 }}>
          <div style={{ maxWidth: 740 }}>
            <span className="label">Forensic Audit Reconstruction</span>
            <h2 className="section-title">What AuditShock catches before you cut a check</h2>
            <p className="muted" style={{ margin: 0 }}>
              Built for contractors with 5 to 200 subcontractors who need hard evidence — not a generic chatbot
              or a monthly COI compliance subscription.
            </p>
          </div>

          <div className="grid grid-3">
            <div className="card">
              <span className="badge badge-high">CARRIER BILL ERRORS</span>
              <h3 style={{ margin: '10px 0 6px' }}>Duplicate Charges &amp; Line Math</h3>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                Reconstructs carrier worksheet charge lines across NCCI or independent bureau class codes plus
                ordered EMR, schedule credits, and flat fees — catching duplicate vendor lines and arithmetic drift.
              </p>
            </div>

            <div className="card">
              <span className="badge badge-warn">RATE &amp; PERIOD CHECKS</span>
              <h3 style={{ margin: '10px 0 6px' }}>Wrong Rates &amp; Out-of-Period Work</h3>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                Compares carrier-billed rates against your actual declarations page, flags charges billed outside
                your policy term, and isolates boundary-spanning work instead of silently guessing dates.
              </p>
            </div>

            <div className="card">
              <span className="badge badge-info">NATIVE PDF &amp; MULTI-COI</span>
              <h3 style={{ margin: '10px 0 6px' }}>Side-by-Side COI Verification</h3>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                Splits bundled multi-COI PDFs page-by-page, extracts WC dates and carriers natively without
                flattening ACORD 25 columns, and lets you confirm every field beside the original PDF in your browser.
              </p>
            </div>

            <div className="card">
              <span className="badge badge-ok">TWO-TIER HONESTY</span>
              <h3 style={{ margin: '10px 0 6px' }}>Preliminary vs. Dispute-Ready</h3>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                See an instant Preliminary Screening view on upload so you know which 3 subcontractors drive 80% of
                your bill, then bulk-confirm work dates to lock in your Verified Evidence total.
              </p>
            </div>

            <div className="card">
              <span className="badge badge-info">NON-OVERLAP SIMULATOR</span>
              <h3 style={{ margin: '10px 0 6px' }}>Ranked Recovery Queue</h3>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                Stop chasing $150 receipts while an $18,000 missing COI sits untouched. Model what-if COI recoveries
                and line removals with zero double-counting across overlapping findings.
              </p>
            </div>

            <div className="card">
              <span className="badge badge-ok">BROKER-READY EXPORT</span>
              <h3 style={{ margin: '10px 0 6px' }}>Indexed Evidence Packet (ZIP)</h3>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                One-click reproducible ZIP containing a summary PDF with full calculation traces, a row-level
                reconciliation CSV, and all original supporting documents neatly indexed for your broker.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 3-STEP WORKFLOW */}
      <section className="funnel-section funnel-section-alt">
        <div className="container grid" style={{ gap: 24 }}>
          <div style={{ maxWidth: 700 }}>
            <span className="label">How It Works</span>
            <h2 className="section-title">From messy QuickBooks export to broker packet in 3 steps</h2>
          </div>

          <div className="grid grid-3">
            <div className="card-subtle">
              <div className="step-num">1</div>
              <h3 style={{ margin: '8px 0 6px' }}>Drop Your Ledger, COIs &amp; Audit Bill</h3>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                Import CSV or Excel (.xlsx) exports straight from QuickBooks with live column mapping and exact-cent
                footer checks. Drop PDFs or phone photos of COIs and carrier worksheets.
              </p>
            </div>

            <div className="card-subtle">
              <div className="step-num">2</div>
              <h3 style={{ margin: '8px 0 6px' }}>Inspect &amp; Confirm Side-by-Side</h3>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                Review extracted COI fields right next to the original PDF page, merge or split vendor aliases
                reversibly, and bulk-confirm work dates without editing hundreds of rows one by one.
              </p>
            </div>

            <div className="card-subtle">
              <div className="step-num">3</div>
              <h3 style={{ margin: '8px 0 6px' }}>Hand Your Broker a Clean Packet</h3>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                Export your indexed Evidence Packet ZIP with every rule citation, calculation trace, and open
                question clearly documented. AuditShock never auto-emails or submits anything to a carrier.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* US COVERAGE & HONEST BOUNDARIES */}
      <section id="states" className="funnel-section">
        <div className="container grid" style={{ gap: 20 }}>
          <div className="space-between">
            <div style={{ maxWidth: 720 }}>
              <span className="label">US Jurisdiction Coverage</span>
              <h2 className="section-title">47 private-market states supported — 4 state funds honestly flagged</h2>
              <p className="muted" style={{ margin: 0 }}>
                Static, versioned rules for all 36 NCCI jurisdictions and 11 Independent Rating Bureau states, with
                explicit abstention where monopolistic state funds apply (ND, OH, WA, WY).
              </p>
            </div>
            <div style={{ minWidth: 260 }}>
              <input
                className="input"
                type="search"
                placeholder="Search state or bureau (e.g. TX, NY, WCIRB)..."
                value={stateSearch}
                onChange={(e) => setStateSearch(e.target.value)}
              />
            </div>
          </div>

          <div className="state-grid">
            {filteredStates.map((j) => {
              const selected = j.code === selectedState;
              return (
                <button
                  key={j.code}
                  type="button"
                  className={`state-chip ${selected ? 'selected' : ''} ${!j.supported ? 'abstention' : ''}`}
                  onClick={() => {
                    setSelectedState(j.code);
                    trackFunnelEvent('state_checked', { jurisdiction: j.code });
                  }}
                >
                  <div className="space-between" style={{ width: '100%' }}>
                    <strong>{j.code}</strong>
                    <span className="muted" style={{ fontSize: 11 }}>
                      {j.bureauAcronym}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, textAlign: 'left', marginTop: 2 }}>{j.name}</div>
                </button>
              );
            })}
          </div>

          {activeProfile && (
            <div className="card-subtle space-between">
              <div style={{ maxWidth: 820 }}>
                <div className="row" style={{ marginBottom: 6 }}>
                  <strong>
                    {activeProfile.name} ({activeProfile.code})
                  </strong>
                  <span className={`badge ${activeProfile.supported ? 'badge-ok' : 'badge-high'}`}>
                    {activeProfile.supported ? `Supported • ${activeProfile.bureauAcronym}` : `Abstention • ${activeProfile.bureauAcronym} State Fund`}
                  </span>
                  {activeProfile.supported && !activeProfile.usesNcciClassCodes && (
                    <span className="badge badge-warn">State-Specific Class Codes</span>
                  )}
                </div>
                <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                  {activeProfile.caveats?.[0] ||
                    `${activeProfile.bureauName} rules apply. Enter class rates directly from your ${activeProfile.code} policy declarations page for exact multi-rate reconstruction.`}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => launch('BILL_RESCUE')}
              >
                Start {activeProfile.code} Scan &rarr;
              </button>
            </div>
          )}
        </div>
      </section>

      {/* PRICING */}
      <section id="pricing" className="funnel-section funnel-section-alt">
        <div className="container grid" style={{ gap: 24 }}>
          <div style={{ maxWidth: 700 }}>
            <span className="label">Simple, Transparent Pricing</span>
            <h2 className="section-title">Scan free first. Pay once only if it earns its keep.</h2>
            <p className="muted" style={{ margin: 0 }}>
              No sales calls. No annual compliance subscription. Your uploaded original files are never held
              hostage behind a paywall.
            </p>
          </div>

          <div className="grid grid-2" style={{ maxWidth: 960 }}>
            <div className="card grid" style={{ gap: 14, alignContent: 'space-between' }}>
              <div className="grid" style={{ gap: 10 }}>
                <span className="badge badge-info" style={{ justifySelf: 'start' }}>
                  FREE AUDIT SCAN
                </span>
                <div style={{ fontSize: 36, fontWeight: 800 }}>
                  $0 <span className="muted" style={{ fontSize: 15, fontWeight: 500 }}>forever</span>
                </div>
                <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                  Verify your ledger totals and see where your real subcontractor exposure lives before spending a
                  dime.
                </p>
                <ul className="check-list">
                  <li>CSV &amp; QuickBooks Excel (.xlsx) import preview with exact cent verification</li>
                  <li>Instant Preliminary Screening exposure &amp; top discrepancy flags</li>
                  <li>Split-pane browser PDF inspection for uploaded COIs</li>
                  <li>Always download or delete your original uploaded files freely</li>
                </ul>
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ width: '100%' }}
                onClick={() => launch('PREP')}
              >
                Start Free Scan
              </button>
            </div>

            <div className="card pricing-featured grid" style={{ gap: 14, alignContent: 'space-between' }}>
              <div className="grid" style={{ gap: 10 }}>
                <span className="badge badge-ok" style={{ justifySelf: 'start' }}>
                  AUDIT RESCUE — ONE-TIME
                </span>
                <div style={{ fontSize: 36, fontWeight: 800 }}>
                  $99 <span className="muted" style={{ fontSize: 15, fontWeight: 500 }}>one-time per audit</span>
                </div>
                <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                  Built for contractors contesting an unexpected carrier bill or closing an active audit cleanly.
                </p>
                <ul className="check-list">
                  <li>Unlimited subcontractors, payments &amp; bundled multi-COI PDFs</li>
                  <li>Full multi-class rate schedule &amp; EMR/credit/fee waterfall reconstruction</li>
                  <li>Carrier worksheet duplicate, math, rate &amp; out-of-period discrepancy audit</li>
                  <li>Non-overlap What-If recovery simulator &amp; ranked action queue</li>
                  <li>Reproducible Indexed Evidence Packet ZIP + Audit Summary PDF for your broker</li>
                </ul>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%' }}
                onClick={() => launch('BILL_RESCUE')}
              >
                Start Free Scan &amp; Unlock When Ready &rarr;
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* PRIVACY & SECURITY */}
      <section className="funnel-section">
        <div className="container">
          <div className="card grid grid-2" style={{ alignItems: 'center', gap: 24 }}>
            <div className="grid" style={{ gap: 10 }}>
              <span className="badge badge-ok" style={{ justifySelf: 'start' }}>
                DEFENSIVE SECURITY ARCHITECTURE
              </span>
              <h2 style={{ margin: 0, fontSize: 24 }}>Zero Data Retention AI. Zero Third-Party Model Leaks.</h2>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                Your vendor ledgers, FEINs, and insurance certificates stay inside private Cloudflare R2 storage
                and are processed strictly on Cloudflare-hosted Workers AI models with Zero Data Retention. No
                third-party LLM API keys, no AI Gateway payload logs, and full one-click audit deletion.
              </p>
            </div>
            <div className="grid" style={{ gap: 10 }}>
              <div className="card-subtle">
                <strong>Deterministic Financial Math</strong>
                <div className="muted" style={{ fontSize: 13 }}>
                  Every dollar figure is calculated in exact BigInt integer cents — never generated by an LLM.
                </div>
              </div>
              <div className="card-subtle">
                <strong>Human Confirmation Gates</strong>
                <div className="muted" style={{ fontSize: 13 }}>
                  AI never auto-accepts a COI or vendor match. Every confirmed record traces back to its exact
                  source document and page number.
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="funnel-section funnel-section-alt">
        <div className="container grid" style={{ gap: 18, maxWidth: 920 }}>
          <div>
            <span className="label">Questions &amp; Honest Boundaries</span>
            <h2 className="section-title">Frequently Asked Questions</h2>
          </div>

          <div className="grid" style={{ gap: 10 }}>
            {FAQS.map((item, index) => {
              const isOpen = openFaq === index;
              return (
                <div key={item.q} className="card" style={{ padding: 0, overflow: 'hidden' }}>
                  <button
                    type="button"
                    className="faq-trigger"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaq(isOpen ? null : index)}
                  >
                    <span>{item.q}</span>
                    <span className="mono" style={{ color: 'var(--accent)', fontSize: 18 }}>
                      {isOpen ? '−' : '+'}
                    </span>
                  </button>
                  {isOpen && (
                    <div style={{ padding: '0 20px 18px', fontSize: 14 }} className="muted">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* FINAL CTA & FOOTER */}
      <section className="funnel-section">
        <div className="container">
          <div className="card final-cta">
            <h2 style={{ margin: '0 0 8px', fontSize: 28 }}>
              Don&apos;t pay an audit bill you haven&apos;t reconstructed.
            </h2>
            <p className="muted" style={{ margin: '0 auto 20px', maxWidth: 620 }}>
              Run a free scan on your subcontractor ledger and COIs in minutes. Unlock the full broker-ready
              Evidence Packet for $99 only when you need it.
            </p>
            <div className="row" style={{ justifyContent: 'center' }}>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => launch('BILL_RESCUE')}
              >
                Start Free Audit Scan &rarr;
              </button>
            </div>
          </div>
        </div>
      </section>

      <footer className="funnel-footer">
        <div className="container space-between" style={{ fontSize: 12 }}>
          <span className="muted">
            AuditShock by Puphr • Documentary reconciliation &amp; audit preparation software — not legal advice
            or an insurance agency.
          </span>
          <span className="muted">
            Results reflect user-confirmed assumptions and require broker or carrier auditor review.
          </span>
        </div>
      </footer>
    </div>
  );
}
