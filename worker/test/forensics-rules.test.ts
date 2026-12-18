import { describe, it, expect, vi } from 'vitest';
import { resolveApplicableRule } from '../src/rules/registry';
import { calculateMultiRateWaterfall } from '../src/rules/exposure';
import {
  buildForensicReport,
  evaluateRecoveryScenario,
  type ForensicAuditInput,
} from '../src/analysis/forensics';
import {
  extractCarrierWorksheetWithDeepSeek,
  validateWorksheetExtractionMath,
} from '../src/ai/worksheet';
import { MODEL_DEEPSEEK_V41_FLASH } from '../src/ai/workers-ai';

describe('Sprint 3: SC Static Rule Registry, Multi-Rate Waterfall, DeepSeek Worksheet & Forensics', () => {
  it('resolves APPROVED SC rules and safely abstains on unsupported states or DRAFT modes', () => {
    const scApproved = resolveApplicableRule('SC', '2025-01-01', 'FULL_VENDOR_PAYMENTS');
    expect(scApproved.supported).toBe(true);
    if (scApproved.supported) {
      expect(scApproved.rule.id).toBe('sc-uninsured-sub-full-payment-v1');
    }

    const unsupportedState = resolveApplicableRule('TX', '2025-01-01', 'FULL_VENDOR_PAYMENTS');
    expect(unsupportedState.supported).toBe(false);
    if (!unsupportedState.supported) {
      expect(unsupportedState.code).toBe('UNSUPPORTED_RULE_NEEDS_REVIEW');
    }

    const draftMode = resolveApplicableRule('SC', '2025-01-01', 'CONDITIONAL_LABOR_MATERIAL_SCENARIO');
    expect(draftMode.supported).toBe(false);
  });

  it('computes multi-class manual premium and ordered modifier waterfall with exact BigInt cents', () => {
    // Roofing 5551: $20,000.00 @ $12.50/$100 = $2,500.00 (250_000 cents)
    // Electrical 5190: $10,000.00 @ $3.25/$100 = $325.00 (32_500 cents)
    // Manual total = $2,825.00 (282_500 cents)
    // EMR 1.12 -> 282_500 * 1.12 = 316_400 cents ($3,164.00)
    // Schedule credit 0.90 -> 316_400 * 0.90 = 284_760 cents ($2,847.60)
    // Expense constant +$200.00 -> 304_760 cents ($3,047.60)
    const waterfall = calculateMultiRateWaterfall(
      [
        { classCode: '5551', exposureCents: 2_000_000, rateMicrosPer100: 12_500_000 },
        { classCode: '5190', exposureCents: 1_000_000, rateMicrosPer100: 3_250_000 },
      ],
      [
        { modifierType: 'EXPENSE_CONSTANT', label: 'Expense Constant', flatCents: 20_000, applyOrder: 3 },
        { modifierType: 'EMR', label: 'Experience Mod 1.12', factorMicros: 1_120_000, applyOrder: 1 },
        { modifierType: 'SCHEDULE_CREDIT', label: '10% Schedule Credit', factorMicros: 900_000, applyOrder: 2 },
      ]
    );

    expect(waterfall.totalExposureCents).toBe(3_000_000);
    expect(waterfall.manualPremiumCents).toBe(282_500);
    expect(waterfall.finalPremiumCents).toBe(304_760);
    expect(waterfall.modifierStatus).toBe('APPLIED');
    expect(waterfall.trace.map((s) => s.step)).toEqual([
      'MANUAL_PREMIUM',
      'EMR',
      'SCHEDULE_CREDIT',
      'EXPENSE_CONSTANT',
    ]);
  });

  it('detects carrier duplicate charges, rate mismatches, line math errors, out-of-period charges, and avoids double counting in scenarios', () => {
    const baseInput: ForensicAuditInput = {
      audit: {
        id: 'audit-sc-1',
        jurisdiction: 'SC',
        policy_period_start: '2025-01-01',
        policy_period_end: '2025-12-31',
        exposure_basis: 'FULL_VENDOR_PAYMENTS',
        wc_rate_micros_per_100: 5_000_000,
        assumptions_confirmed_at: '2026-01-01T00:00:00Z',
      },
      vendors: [
        { id: 'v-roof', canonical_name: 'Smith Roofing LLC', normalized_name: 'smith roofing' },
        { id: 'v-elec', canonical_name: 'Bright Electric Inc', normalized_name: 'bright electric' },
      ],
      payments: [
        {
          id: 'p1',
          vendor_id: 'v-roof',
          source_document_id: 'doc-ledger',
          amount_cents: 1_000_000, // $10,000
          work_start_date: '2025-05-01',
          work_end_date: '2025-05-31',
          vendor_class_code: '5551',
        },
        {
          id: 'p2',
          vendor_id: 'v-elec',
          source_document_id: 'doc-ledger',
          amount_cents: 500_000, // $5,000
          work_start_date: '2025-06-01',
          work_end_date: '2025-06-30',
          vendor_class_code: '5190',
        },
      ],
      confirmedCoverages: [],
      pendingMatches: [],
      classRates: [
        { class_code: '5551', description: 'Roofing', rate_micros_per_100: 10_000_000, confirmed_by_user: 1 },
        { class_code: '5190', description: 'Electrical', rate_micros_per_100: 4_000_000, confirmed_by_user: 1 },
      ],
      modifiers: [],
      carrierLines: [
        {
          id: 'cl-1',
          vendor_id: 'v-roof',
          raw_label: 'Smith Roofing LLC',
          class_code: '5551',
          work_start_date: '2025-05-01',
          work_end_date: '2025-05-31',
          billed_exposure_cents: 1_000_000,
          billed_rate_micros_per_100: 12_000_000, // Rate mismatch ($12 vs $10 policy rate -> +$200 overcharge)
          billed_premium_cents: 130_000, // Math mismatch ($1,300 billed vs $1,200 at $12 rate -> +$100 math delta)
          review_status: 'CONFIRMED',
        },
        {
          id: 'cl-2',
          vendor_id: 'v-roof',
          raw_label: 'Smith Roofing LLC',
          class_code: '5551',
          work_start_date: '2025-05-01',
          work_end_date: '2025-05-31',
          billed_exposure_cents: 1_000_000, // Duplicate charge!
          billed_rate_micros_per_100: 10_000_000,
          billed_premium_cents: 100_000,
          review_status: 'CONFIRMED',
        },
        {
          id: 'cl-3',
          vendor_id: 'v-elec',
          raw_label: 'Bright Electric Inc (Prior Year)',
          class_code: '5190',
          work_start_date: '2024-11-01',
          work_end_date: '2024-11-30', // Out of period!
          billed_exposure_cents: 500_000,
          billed_rate_micros_per_100: 4_000_000,
          billed_premium_cents: 20_000,
          review_status: 'CONFIRMED',
        },
      ],
    };

    const report = buildForensicReport(baseInput);
    const categories = report.findings.map((f) => f.category);
    expect(categories).toContain('DUPLICATE_CARRIER_CHARGE');
    expect(categories).toContain('BILL_MATH_MISMATCH');
    expect(categories).toContain('RATE_MISMATCH');
    expect(categories).toContain('OUT_OF_PERIOD_CHARGE');
    expect(categories).toContain('MISSING_COI');

    // Ranked recovery actions must be sorted descending by dollar impact
    const impacts = report.rankedRecoveryActions.map((f) => f.impact_cents!);
    expect(impacts).toEqual([...impacts].sort((a, b) => b - a));

    // Non-overlap scenario: removing duplicate line cl-2 AND obtaining COI for v-roof
    // must NOT double-count v-roof's removal on carrier premium (carrier baseline = $1,200 + $1,000 + $200 = $2,400;
    // after removing v-roof entirely, only cl-3 ($200) remains -> delta = $2,200 exact, NOT $2,200 + $1,000!)
    const scenario = evaluateRecoveryScenario(baseInput, {
      assumedCoveredVendorIds: ['v-roof'],
      removedCarrierLineIds: ['cl-2'],
    });
    expect(scenario.nonOverlapGuarantee).toBe(true);
    expect(scenario.baselineCarrierPremiumCents).toBe(240_000);
    expect(scenario.scenarioCarrierPremiumCents).toBe(20_000);
    expect(scenario.carrierPremiumDeltaCents).toBe(220_000);
    expect(scenario.baselineLedgerPremiumCents).toBe(120_000); // $1,000 roof + $200 elec
    expect(scenario.scenarioLedgerPremiumCents).toBe(20_000); // only $200 elec left
    expect(scenario.ledgerPremiumDeltaCents).toBe(100_000);
  });

  it('extracts carrier worksheet via DeepSeek V4.1 Flash 1214 and validates line math deterministically', async () => {
    const aiRun = vi.fn().mockResolvedValue({
      usage: { input_tokens: 4000, output_tokens: 600 },
      choices: [
        {
          message: {
            content: JSON.stringify({
              carrier_name: 'Travelers',
              policy_number: 'UB-12345',
              reported_total_exposure_cents: 1_000_000,
              reported_total_premium_cents: 150_000,
              charge_lines: [
                {
                  raw_label: 'Smith Roofing LLC',
                  class_code: '5551',
                  billed_exposure_cents: 1_000_000,
                  billed_rate_micros_per_100: 10_000_000,
                  billed_premium_cents: 150_000, // Deliberately wrong vs $1,000.00 (100_000c)
                },
              ],
              modifiers: [],
            }),
          },
        },
      ],
    });
    const db = {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () => (sql.includes('SUM(estimated_cost_micros)') ? { total: 0 } : null),
          run: async () => ({ success: true }),
        }),
      }),
    };

    const { extraction, validation } = await extractCarrierWorksheetWithDeepSeek(
      { AI: { run: aiRun }, AUDITSHOCK_DB: db } as any,
      'a1',
      'd1',
      1,
      { markdownText: 'Carrier Audit Worksheet: Smith Roofing $10,000 @ $10.00 = $1,500' }
    );

    expect(aiRun.mock.calls[0]![0]).toBe(MODEL_DEEPSEEK_V41_FLASH);
    expect(extraction.charge_lines).toHaveLength(1);
    expect(validation.lineMathDiscrepancies).toHaveLength(1);
    expect(validation.lineMathDiscrepancies[0]!.deltaCents).toBe(50_000);

    // Direct helper test
    expect(validateWorksheetExtractionMath(extraction).reconstructedLineExposureCents).toBe(1_000_000);
  });
});
