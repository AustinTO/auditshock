import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { previewLedgerImport } from '../src/parsers/ledger';
import { buildForensicReport } from '../src/analysis/forensics';

describe('Golden Eval Suite: Messy QuickBooks CSV & SC Multi-Class Carrier Worksheet', () => {
  it('reconciles fixtures/synthetic/qb-messy-ledger.csv to exact integer cents with footer exclusion', async () => {
    const csvBytes = readFileSync('../fixtures/synthetic/qb-messy-ledger.csv');
    const expected = JSON.parse(
      readFileSync('../fixtures/synthetic/sc-carrier-worksheet.expected.json', 'utf8')
    ).expected_qb_ledger;

    const preview = await previewLedgerImport({
      filename: 'qb-messy-ledger.csv',
      bytes: new Uint8Array(csvBytes),
    });

    expect(preview.summary).toEqual({
      parsedCount: expected.parsed_count,
      skippedCount: expected.skipped_count,
      rejectedCount: expected.rejected_count,
      totalCents: expected.total_cents,
      uniqueVendorCount: expected.unique_vendor_count,
    });
    expect(preview.rows[0].paymentDate).toBe('2025-03-14');
    expect(preview.rows[1].amountCents).toBe(-45000);
    expect(preview.rows[3].classCode).toBe('5445');
  });

  it('matches independent expected math and finding categories on fixtures/synthetic/sc-carrier-worksheet.json', () => {
    const input = JSON.parse(readFileSync('../fixtures/synthetic/sc-carrier-worksheet.json', 'utf8'));
    const expected = JSON.parse(
      readFileSync('../fixtures/synthetic/sc-carrier-worksheet.expected.json', 'utf8')
    );

    const report = buildForensicReport(input);

    expect(report.ruleStatus.supported).toBe(true);
    expect(report.ruleStatus.primaryRuleId).toBe('sc-uninsured-sub-full-payment-v1');

    // Carrier waterfall math:
    // Manual = $1,080 + $880 + $140 = $2,100.00 (210_000c)
    // EMR 1.10 -> 231_000c; Schedule Credit 0.95 -> 219_450c; Expense Constant +20_000c -> 239_450c
    expect(report.reconstruction.carrierBilledExposureCents).toBe(
      expected.expected_reconstruction.carrier_billed_exposure_cents
    );
    expect(report.reconstruction.carrierBilledPremiumCents).toBe(
      expected.expected_reconstruction.carrier_billed_premium_cents
    );
    expect(report.reconstruction.reconstructedCarrierWaterfall.manualPremiumCents).toBe(
      expected.expected_reconstruction.reconstructed_carrier_manual_premium_cents
    );
    expect(report.reconstruction.reconstructedCarrierWaterfall.finalPremiumCents).toBe(
      expected.expected_reconstruction.reconstructed_carrier_final_premium_cents
    );

    // Ledger uncovered waterfall math:
    // v-elec is covered ($0); v-drywall spans boundary (separate finding); v-roof = $8,000 @ $11/$100 = $880.00 (88_000c)
    // EMR 1.10 -> 96_800c; Schedule Credit 0.95 -> 91_960c; Expense Constant +20_000c -> 111_960c
    expect(report.reconstruction.reconstructedLedgerWaterfall.totalExposureCents).toBe(
      expected.expected_reconstruction.reconstructed_ledger_uncovered_exposure_cents
    );
    expect(report.reconstruction.reconstructedLedgerWaterfall.manualPremiumCents).toBe(
      expected.expected_reconstruction.reconstructed_ledger_manual_premium_cents
    );
    expect(report.reconstruction.reconstructedLedgerWaterfall.finalPremiumCents).toBe(
      expected.expected_reconstruction.reconstructed_ledger_final_premium_cents
    );

    const categories = new Set(report.findings.map((f) => f.category));
    for (const cat of expected.expected_finding_categories) {
      expect(categories.has(cat)).toBe(true);
    }

    // 100% of material findings carry a rule_id and calculation_trace
    for (const finding of report.findings) {
      expect(finding.rule_id).toBeTruthy();
      expect(finding.calculation_trace).toBeTruthy();
    }
  });
});
