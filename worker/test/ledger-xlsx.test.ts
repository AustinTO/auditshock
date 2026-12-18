import { describe, it, expect } from 'vitest';
import { previewLedgerImport, parseFlexibleMoneyToCents, normalizeFlexibleDate } from '../src/parsers/ledger';
import { parseXlsxWorkbook } from '../src/parsers/xlsx';
import { buildMinimalXlsx, buildStoredZip } from './helpers/xlsx-builder';

describe('Sprint 2: Forgiving CSV/XLSX Ledger Import & Security Caps', () => {
  it('parses accounting negative formats and US dates accurately', () => {
    expect(parseFlexibleMoneyToCents('$1,250.50')).toBe(125050);
    expect(parseFlexibleMoneyToCents('($150.00)')).toBe(-15000);
    expect(parseFlexibleMoneyToCents('-$42.10')).toBe(-4210);
    expect(normalizeFlexibleDate('8/6/2025')).toBe('2025-08-06');
    expect(normalizeFlexibleDate('02/29/2024')).toBe('2024-02-29');
    expect(normalizeFlexibleDate('02/29/2025')).toBeUndefined();
  });

  it('parses messy QuickBooks-style XLSX exports with banner headers, Excel serial dates, refunds, and TOTAL footer', async () => {
    // Excel serial 45875 = 2025-08-06
    const xlsxBytes = buildMinimalXlsx('Vendor Expenses', [
      ['Apex Build & Remodel LLC'],
      ['Expenses by Vendor Detail — 2025'],
      [''],
      ['Vendor Name', 'Transaction Date', 'Amount Paid', 'Memo/Description'],
      ['Smith Roofing LLC', { excelDateSerial: 45875 }, '$4,500.00', 'Roof Tear-Off'],
      ['Smith Roofing, L.L.C.', '08/15/2025', '($250.00)', 'Material Credit'],
      ['ABC Framing Corp', '2025-09-01', '$12,000.00', 'Framing Draw 1'],
      ['TOTAL', '', '$16,250.00', ''],
    ]);

    const workbook = await parseXlsxWorkbook(xlsxBytes);
    expect(workbook.sheetName).toBe('Vendor Expenses');

    const preview = await previewLedgerImport({
      filename: 'qb-export.xlsx',
      bytes: xlsxBytes,
    });

    expect(preview.format).toBe('xlsx');
    expect(preview.headerRowIndex).toBe(3);
    expect(preview.rejectedRows).toHaveLength(0);
    expect(preview.skippedRows).toHaveLength(1);
    expect(preview.skippedRows[0]!.reason).toBe('SUMMARY_FOOTER_ROW');
    expect(preview.summary).toEqual({
      parsedCount: 3,
      skippedCount: 1,
      rejectedCount: 0,
      totalCents: 1625000, // 4500.00 - 250.00 + 12000.00 = $16,250.00 exact
      uniqueVendorCount: 2, // Smith Roofing normalized + ABC Framing
    });
    expect(preview.rows[0]!.paymentDate).toBe('2025-08-06');
    expect(preview.rows[1]!.amountCents).toBe(-25000);
  });

  it('reports malformed rows in rejectedRows without silently dropping them', async () => {
    const csv = 'Vendor,Date,Amount\nGood Vendor,06/01/2026,$100.00\nBad Date Co,02/30/2026,$50.00\nTOTAL,,$150.00\n';
    const preview = await previewLedgerImport({
      filename: 'mixed.csv',
      bytes: new TextEncoder().encode(csv),
    });
    expect(preview.rows).toHaveLength(1);
    expect(preview.skippedRows).toHaveLength(1);
    expect(preview.rejectedRows).toHaveLength(1);
    expect(preview.rejectedRows[0]!.error).toContain('invalid date');
  });

  it('rejects oversized XLSX archives exceeding entry count safety cap', async () => {
    const manyEntries = Array.from({ length: 205 }, (_, i) => ({
      name: `entry_${i}.txt`,
      content: 'x',
    }));
    const maliciousZip = buildStoredZip(manyEntries);
    await expect(parseXlsxWorkbook(maliciousZip)).rejects.toThrow('entry safety limit');
  });
});
