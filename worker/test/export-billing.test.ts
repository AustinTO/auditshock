import { describe, it, expect } from 'vitest';
import { buildEvidencePacketZip } from '../src/export/packet';
import { buildForensicReport, type ForensicAuditInput } from '../src/analysis/forensics';
import {
  computeStripeHmacHex,
  verifyStripeWebhookSignature,
} from '../src/billing/stripe';

describe('Sprint 3: Reproducible Evidence Packet Export & Stripe Webhook Security', () => {
  it('builds a reproducible ZIP containing 00_Audit_Summary.pdf, 01_Reconciliation_Ledger.csv, and original evidence bytes', async () => {
    const forensicInput: ForensicAuditInput = {
      audit: {
        id: 'audit-exp',
        jurisdiction: 'SC',
        policy_period_start: '2025-01-01',
        policy_period_end: '2025-12-31',
        exposure_basis: 'FULL_VENDOR_PAYMENTS',
        wc_rate_micros_per_100: 5_000_000,
        assumptions_confirmed_at: '2026-01-01T00:00:00Z',
      },
      vendors: [{ id: 'v1', canonical_name: 'Smith Roofing LLC', normalized_name: 'smith roofing' }],
      payments: [
        {
          id: 'p1',
          vendor_id: 'v1',
          source_document_id: 'doc1',
          amount_cents: 150_000,
          payment_date: '2025-06-01',
          work_start_date: '2025-06-01',
          work_end_date: '2025-06-15',
          vendor_class_code: '5551',
        },
      ],
      confirmedCoverages: [],
      pendingMatches: [],
      classRates: [{ class_code: '5551', description: 'Roofing', rate_micros_per_100: 8_000_000, confirmed_by_user: 1 }],
      modifiers: [],
      carrierLines: [],
    };
    const report = buildForensicReport(forensicInput);
    const params = {
      auditName: '2025 SC Workers Comp Audit',
      generatedAtIso: '2026-12-17T12:00:00.000Z',
      forensicInput,
      report,
      documents: [
        {
          id: 'doc1',
          original_filename: 'ledger.csv',
          document_type: 'vendor_ledger',
          processing_status: 'PROCESSED',
          bytes: new TextEncoder().encode('Vendor,Amount\nSmith Roofing LLC,1500.00\n'),
        },
      ],
    };

    const zip1 = await buildEvidencePacketZip(params);
    const zip2 = await buildEvidencePacketZip(params);

    // Byte-for-byte reproducible for identical inputs
    expect(zip1.byteLength).toBeGreaterThan(500);
    expect(Buffer.from(zip1).equals(Buffer.from(zip2))).toBe(true);

    // Verify ZIP signature and embedded file entries
    expect(zip1[0]).toBe(0x50);
    expect(zip1[1]).toBe(0x4b);
    const rawAscii = new TextDecoder('latin1').decode(zip1);
    expect(rawAscii).toContain('00_Audit_Summary.pdf');
    expect(rawAscii).toContain('01_Reconciliation_Ledger.csv');
    expect(rawAscii).toContain('02_Supporting_Evidence/01_ledger.csv');
    expect(rawAscii).toContain('%PDF-1.7');
    expect(rawAscii).toContain('Smith Roofing LLC,1500.00,150000');
  });

  it('verifies valid Stripe webhook HMAC-SHA256 signatures and rejects tampered or replayed payloads', async () => {
    const secret = 'whsec_test_secret_12345';
    const payload = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
    const now = 1_760_000_000;
    const sig = await computeStripeHmacHex(secret, `${now}.${payload}`);

    expect(
      await verifyStripeWebhookSignature(payload, `t=${now},v1=${sig}`, secret, now + 10)
    ).toBe(true);

    // Tampered body fails
    expect(
      await verifyStripeWebhookSignature(payload + ' ', `t=${now},v1=${sig}`, secret, now + 10)
    ).toBe(false);

    // Expired timestamp (> 5 min replay window) fails
    expect(
      await verifyStripeWebhookSignature(payload, `t=${now},v1=${sig}`, secret, now + 400)
    ).toBe(false);

    // Wrong signature fails
    expect(
      await verifyStripeWebhookSignature(payload, `t=${now},v1=${'0'.repeat(64)}`, secret, now + 10)
    ).toBe(false);
  });
});
