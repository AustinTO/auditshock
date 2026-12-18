import { describe, it, expect } from 'vitest';
import {
  US_JURISDICTIONS,
  getJurisdictionProfile,
  listSupportedJurisdictions,
  resolveApplicableRule,
} from '../src/rules/registry';
import { buildForensicReport, type ForensicAuditInput } from '../src/analysis/forensics';

describe('US Multi-State Workers Comp Jurisdiction Registry (51 US Jurisdictions)', () => {
  it('covers all 50 US states + DC uniquely across NCCI (36), Independent Bureaus (11), and Monopolistic State Funds (4)', () => {
    expect(US_JURISDICTIONS).toHaveLength(51);
    const codes = new Set(US_JURISDICTIONS.map((j) => j.code));
    expect(codes.size).toBe(51);

    const ncci = US_JURISDICTIONS.filter((j) => j.regime === 'NCCI');
    const independent = US_JURISDICTIONS.filter((j) => j.regime === 'INDEPENDENT_BUREAU');
    const monopolistic = US_JURISDICTIONS.filter((j) => j.regime === 'MONOPOLISTIC_STATE_FUND');

    expect(ncci).toHaveLength(36);
    expect(independent).toHaveLength(11);
    expect(monopolistic.map((m) => m.code).sort()).toEqual(['ND', 'OH', 'WA', 'WY']);
    expect(listSupportedJurisdictions()).toHaveLength(47);
  });

  it('preserves South Carolina rule IDs and resolves NCCI & Independent Bureau states accurately', () => {
    const sc = resolveApplicableRule('SC', '2025-01-01', 'FULL_VENDOR_PAYMENTS');
    expect(sc.supported).toBe(true);
    if (sc.supported) expect(sc.rule.id).toBe('sc-uninsured-sub-full-payment-v1');

    const tx = resolveApplicableRule('TX', '2025-01-01', 'FULL_VENDOR_PAYMENTS');
    expect(tx.supported).toBe(true);
    if (tx.supported) {
      expect(tx.rule.id).toBe('ncci-tx-uninsured-sub-full-payment-v1');
      expect(tx.profile.caveats.join(' ')).toContain('DWC Form-83');
    }

    const ny = resolveApplicableRule('NY', '2025-01-01', 'FULL_VENDOR_PAYMENTS');
    expect(ny.supported).toBe(true);
    if (ny.supported) {
      expect(ny.rule.id).toBe('nycirb-ny-uninsured-sub-full-payment-v1');
      expect(ny.profile.usesNcciClassCodes).toBe(false);
      expect(ny.profile.caveats.join(' ')).toContain('C-105.2');
    }

    const ca = resolveApplicableRule('CA', '2025-01-01', 'FULL_VENDOR_PAYMENTS');
    expect(ca.supported).toBe(true);
    if (ca.supported) {
      expect(ca.profile.bureauAcronym).toBe('WCIRB');
      expect(ca.profile.usesNcciClassCodes).toBe(false);
    }

    const nc = resolveApplicableRule('NC', '2025-01-01', 'FULL_VENDOR_PAYMENTS');
    expect(nc.supported).toBe(true);
    if (nc.supported) {
      expect(nc.profile.bureauAcronym).toBe('NCRB');
      expect(nc.profile.usesNcciClassCodes).toBe(true);
    }
  });

  it('explicitly abstains on monopolistic state-fund states (ND, OH, WA, WY) and unknown codes', () => {
    for (const code of ['ND', 'OH', 'WA', 'WY']) {
      const res = resolveApplicableRule(code, '2025-01-01', 'FULL_VENDOR_PAYMENTS');
      expect(res.supported).toBe(false);
      if (!res.supported) {
        expect(res.code).toBe('UNSUPPORTED_RULE_NEEDS_REVIEW');
        expect(res.profile?.regime).toBe('MONOPOLISTIC_STATE_FUND');
      }
    }

    const unknown = resolveApplicableRule('ZZ', '2025-01-01', 'FULL_VENDOR_PAYMENTS');
    expect(unknown.supported).toBe(false);
    expect(getJurisdictionProfile('ZZ')).toBeNull();
  });

  it('surfaces New York C-105.2 guidance and suppresses invalid per-$100 exposure on Washington monopolistic audits', () => {
    const base: ForensicAuditInput = {
      audit: {
        id: 'a-ny',
        jurisdiction: 'NY',
        policy_period_start: '2025-01-01',
        policy_period_end: '2025-12-31',
        exposure_basis: 'FULL_VENDOR_PAYMENTS',
        wc_rate_micros_per_100: 8_000_000,
        assumptions_confirmed_at: '2026-01-01T00:00:00Z',
      },
      vendors: [{ id: 'v1', canonical_name: 'Empire Drywall LLC', normalized_name: 'empire drywall' }],
      payments: [
        {
          id: 'p1',
          vendor_id: 'v1',
          source_document_id: 'doc1',
          amount_cents: 1_000_000,
          work_start_date: '2025-04-01',
          work_end_date: '2025-04-15',
        },
      ],
      confirmedCoverages: [],
      pendingMatches: [],
      classRates: [],
      modifiers: [],
      carrierLines: [],
    };

    const nyReport = buildForensicReport(base);
    expect(nyReport.ruleStatus.supported).toBe(true);
    const missingFinding = nyReport.findings.find((f) => f.category === 'MISSING_COI');
    expect(missingFinding?.next_action).toContain('C-105.2');
    expect(missingFinding?.impact_cents).toBe(80_000);

    const waReport = buildForensicReport({
      ...base,
      audit: { ...base.audit, id: 'a-wa', jurisdiction: 'WA' },
    });
    expect(waReport.ruleStatus.supported).toBe(false);
    expect(waReport.findings.some((f) => f.category === 'UNSUPPORTED_RULE_NEEDS_REVIEW')).toBe(true);
    const waMissing = waReport.findings.find((f) => f.category === 'MISSING_COI');
    expect(waMissing?.impact_cents).toBeNull();
  });
});
