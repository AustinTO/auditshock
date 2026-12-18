import { parseCsvRecords } from './csv';
import { parseMoneyToCents } from './money';
import { parseXlsxWorkbook } from './xlsx';
import { normalizeName } from '../matching/normalize-name';

export interface LedgerColumnMapping {
  headerRowIndex?: number | undefined;
  vendor?: string | undefined;
  amount?: string | undefined;
  date?: string | undefined;
  memo?: string | undefined;
  workStart?: string | undefined;
  workEnd?: string | undefined;
  classCode?: string | undefined;
}

export interface ParsedForgivingLedgerRow {
  rowNumber: number;
  vendorName: string;
  normalizedVendorName: string;
  amountCents: number;
  paymentDate?: string | undefined;
  workStartDate?: string | undefined;
  workEndDate?: string | undefined;
  memo?: string | undefined;
  classCode?: string | undefined;
}

export interface SkippedLedgerRow {
  rowNumber: number;
  reason: 'BLANK_ROW' | 'SUMMARY_FOOTER_ROW';
  raw: string[];
}

export interface RejectedLedgerRow {
  rowNumber: number;
  error: string;
  raw: string[];
}

export interface LedgerImportPreview {
  format: 'csv' | 'xlsx';
  sheetNames: string[];
  sheetName: string | null;
  headerRowIndex: number;
  headers: string[];
  mapping: {
    vendor: string;
    amount: string;
    date?: string | undefined;
    memo?: string | undefined;
    workStart?: string | undefined;
    workEnd?: string | undefined;
    classCode?: string | undefined;
  };
  rows: ParsedForgivingLedgerRow[];
  skippedRows: SkippedLedgerRow[];
  rejectedRows: RejectedLedgerRow[];
  summary: {
    parsedCount: number;
    skippedCount: number;
    rejectedCount: number;
    totalCents: number;
    uniqueVendorCount: number;
  };
}

const VENDOR_CANDIDATES = ['vendor', 'vendor name', 'payee', 'supplier', 'subcontractor', 'name'];
const AMOUNT_CANDIDATES = ['amount', 'payment amount', 'amount paid', 'total', 'payment', 'paid', 'debit'];
const DATE_CANDIDATES = ['payment date', 'payment_date', 'date', 'transaction date', 'check date', 'paid date'];
const MEMO_CANDIDATES = ['memo', 'memo/description', 'description', 'notes', 'reference'];
const WORK_START_CANDIDATES = ['work start', 'work_start_date', 'service start', 'work start date'];
const WORK_END_CANDIDATES = ['work end', 'work_end_date', 'service end', 'work end date'];
const CLASS_CODE_CANDIDATES = ['class code', 'class_code', 'wc class', 'ncci', 'class'];

export function parseFlexibleMoneyToCents(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Missing monetary amount');
  const accountingNeg = /^\(\s*\$?\s*([^)]+?)\s*\)$/.exec(trimmed);
  if (accountingNeg) {
    const inner = accountingNeg[1]!.trim();
    if (inner.startsWith('-') || inner.startsWith('+')) throw new Error('Invalid monetary amount');
    return -parseMoneyToCents(inner);
  }
  const negDollar = /^-\s*\$\s*(.+)$/.exec(trimmed);
  if (negDollar) return -parseMoneyToCents(negDollar[1]!.trim());
  return parseMoneyToCents(trimmed);
}

export function normalizeFlexibleDate(raw: string): string | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  let iso = value;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (us) {
    iso = `${us[3]}-${us[1]!.padStart(2, '0')}-${us[2]!.padStart(2, '0')}`;
  } else {
    const slashIso = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(value);
    if (slashIso) {
      iso = `${slashIso[1]}-${slashIso[2]!.padStart(2, '0')}-${slashIso[3]!.padStart(2, '0')}`;
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return undefined;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : undefined;
}

function normalizeHeaderCell(cell: string): string {
  return cell.trim().replace(/^"|"$/g, '').toLowerCase();
}

function pickHeader(normalizedHeaders: string[], candidates: string[]): string | undefined {
  return candidates.find((candidate) => normalizedHeaders.includes(candidate));
}

function detectHeaderRow(
  matrix: string[][],
  override?: LedgerColumnMapping | undefined
): { headerRowIndex: number; headers: string[]; normalizedHeaders: string[] } {
  if (override?.headerRowIndex !== undefined) {
    const row = matrix[override.headerRowIndex];
    if (!row) throw new Error(`Header row index ${override.headerRowIndex} out of bounds`);
    const headers = row.map((c) => c.trim());
    return {
      headerRowIndex: override.headerRowIndex,
      headers,
      normalizedHeaders: headers.map(normalizeHeaderCell),
    };
  }

  const scanLimit = Math.min(matrix.length, 25);
  for (let i = 0; i < scanLimit; i++) {
    const row = matrix[i]!;
    const normalized = row.map(normalizeHeaderCell);
    const hasVendor = override?.vendor
      ? normalized.includes(override.vendor.trim().toLowerCase())
      : Boolean(pickHeader(normalized, VENDOR_CANDIDATES));
    const hasAmount = override?.amount
      ? normalized.includes(override.amount.trim().toLowerCase())
      : Boolean(pickHeader(normalized, AMOUNT_CANDIDATES));
    if (hasVendor && hasAmount) {
      return {
        headerRowIndex: i,
        headers: row.map((c) => c.trim()),
        normalizedHeaders: normalized,
      };
    }
  }

  throw new Error('Ledger requires vendor and amount columns');
}

function isSummaryVendorLabel(vendor: string): boolean {
  return /^(grand\s+)?(total|subtotal)s?(\s*[:\-].*|\s+for\b.*)?$/i.test(vendor.trim());
}

export async function previewLedgerImport(input: {
  filename: string;
  mimeType?: string | undefined;
  bytes: Uint8Array;
  sheetName?: string | undefined;
  mapping?: LedgerColumnMapping | undefined;
}): Promise<LedgerImportPreview> {
  const isXlsx =
    /\.xlsx$/i.test(input.filename) ||
    input.mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  let format: 'csv' | 'xlsx' = 'csv';
  let sheetNames: string[] = [];
  let sheetName: string | null = null;
  let matrix: string[][];

  if (isXlsx) {
    format = 'xlsx';
    const workbook = await parseXlsxWorkbook(input.bytes, input.sheetName);
    sheetNames = workbook.sheetNames;
    sheetName = workbook.sheetName;
    matrix = workbook.rows;
  } else {
    const content = new TextDecoder('utf-8', { fatal: true }).decode(input.bytes).replace(/^\uFEFF/, '');
    matrix = parseCsvRecords(content);
  }

  if (!matrix.length) throw new Error('Ledger file is empty');

  const { headerRowIndex, headers, normalizedHeaders } = detectHeaderRow(matrix, input.mapping);
  const nonEmptyHeaders = normalizedHeaders.filter(Boolean);
  if (new Set(nonEmptyHeaders).size !== nonEmptyHeaders.length) {
    throw new Error('Duplicate ledger column headers');
  }

  const vendorCol = input.mapping?.vendor?.trim().toLowerCase() ?? pickHeader(normalizedHeaders, VENDOR_CANDIDATES);
  const amountCol = input.mapping?.amount?.trim().toLowerCase() ?? pickHeader(normalizedHeaders, AMOUNT_CANDIDATES);
  if (!vendorCol || !amountCol) throw new Error('Ledger requires vendor and amount columns');

  const indexFor = (col: string): number => {
    const idx = normalizedHeaders.indexOf(col.trim().toLowerCase());
    if (idx === -1) throw new Error(`Mapped column not found: ${col}`);
    return idx;
  };

  const vendorIdx = indexFor(vendorCol);
  const amountIdx = indexFor(amountCol);
  const dateCol = input.mapping?.date?.trim().toLowerCase() ?? pickHeader(normalizedHeaders, DATE_CANDIDATES);
  const memoCol = input.mapping?.memo?.trim().toLowerCase() ?? pickHeader(normalizedHeaders, MEMO_CANDIDATES);
  const workStartCol =
    input.mapping?.workStart?.trim().toLowerCase() ?? pickHeader(normalizedHeaders, WORK_START_CANDIDATES);
  const workEndCol =
    input.mapping?.workEnd?.trim().toLowerCase() ?? pickHeader(normalizedHeaders, WORK_END_CANDIDATES);
  const classCodeCol =
    input.mapping?.classCode?.trim().toLowerCase() ?? pickHeader(normalizedHeaders, CLASS_CODE_CANDIDATES);

  const dateIdx = dateCol ? indexFor(dateCol) : -1;
  const memoIdx = memoCol ? indexFor(memoCol) : -1;
  const workStartIdx = workStartCol ? indexFor(workStartCol) : -1;
  const workEndIdx = workEndCol ? indexFor(workEndCol) : -1;
  const classCodeIdx = classCodeCol ? indexFor(classCodeCol) : -1;

  const rows: ParsedForgivingLedgerRow[] = [];
  const skippedRows: SkippedLedgerRow[] = [];
  const rejectedRows: RejectedLedgerRow[] = [];
  let totalCents = 0n;
  const uniqueVendors = new Set<string>();

  for (let i = headerRowIndex + 1; i < matrix.length; i++) {
    const cols = matrix[i]!;
    const rowNumber = i + 1;
    if (cols.every((cell) => cell.trim() === '')) {
      skippedRows.push({ rowNumber, reason: 'BLANK_ROW', raw: cols });
      continue;
    }

    const vendorRaw = (cols[vendorIdx] ?? '').trim();
    const amountRaw = (cols[amountIdx] ?? '').trim();

    if (isSummaryVendorLabel(vendorRaw)) {
      skippedRows.push({ rowNumber, reason: 'SUMMARY_FOOTER_ROW', raw: cols });
      continue;
    }

    const otherTextPresent = cols.some(
      (cell, idx) => idx !== vendorIdx && idx !== amountIdx && cell.trim() !== ''
    );
    if (!vendorRaw && amountRaw && !otherTextPresent && i >= matrix.length - 2 && rows.length > 0) {
      skippedRows.push({ rowNumber, reason: 'SUMMARY_FOOTER_ROW', raw: cols });
      continue;
    }

    if (!vendorRaw) {
      rejectedRows.push({ rowNumber, error: `Row ${rowNumber} has no vendor`, raw: cols });
      continue;
    }

    const normalizedVendorName = normalizeName(vendorRaw).replace(/\s+/g, ' ').trim();
    if (!normalizedVendorName) {
      rejectedRows.push({
        rowNumber,
        error: `Row ${rowNumber} vendor has no usable business name`,
        raw: cols,
      });
      continue;
    }

    let amountCents: number;
    try {
      amountCents = parseFlexibleMoneyToCents(amountRaw);
    } catch {
      rejectedRows.push({
        rowNumber,
        error: `Row ${rowNumber} has an invalid monetary amount: ${amountRaw}`,
        raw: cols,
      });
      continue;
    }

    let paymentDate: string | undefined;
    if (dateIdx !== -1 && (cols[dateIdx] ?? '').trim()) {
      paymentDate = normalizeFlexibleDate(cols[dateIdx]!);
      if (!paymentDate) {
        rejectedRows.push({
          rowNumber,
          error: `Row ${rowNumber} has an invalid date: ${cols[dateIdx]}`,
          raw: cols,
        });
        continue;
      }
    }

    let workStartDate: string | undefined;
    if (workStartIdx !== -1 && (cols[workStartIdx] ?? '').trim()) {
      workStartDate = normalizeFlexibleDate(cols[workStartIdx]!);
      if (!workStartDate) {
        rejectedRows.push({
          rowNumber,
          error: `Row ${rowNumber} has an invalid work start date`,
          raw: cols,
        });
        continue;
      }
    }

    let workEndDate: string | undefined;
    if (workEndIdx !== -1 && (cols[workEndIdx] ?? '').trim()) {
      workEndDate = normalizeFlexibleDate(cols[workEndIdx]!);
      if (!workEndDate) {
        rejectedRows.push({
          rowNumber,
          error: `Row ${rowNumber} has an invalid work end date`,
          raw: cols,
        });
        continue;
      }
    }

    if (workStartDate && workEndDate && workStartDate > workEndDate) {
      rejectedRows.push({
        rowNumber,
        error: `Row ${rowNumber} work dates are reversed`,
        raw: cols,
      });
      continue;
    }

    const memo = memoIdx !== -1 ? (cols[memoIdx] ?? '').trim() : undefined;
    const classCode = classCodeIdx !== -1 ? (cols[classCodeIdx] ?? '').trim() : undefined;

    totalCents += BigInt(amountCents);
    uniqueVendors.add(normalizedVendorName);

    rows.push({
      rowNumber,
      vendorName: vendorRaw,
      normalizedVendorName,
      amountCents,
      ...(paymentDate ? { paymentDate } : {}),
      ...(workStartDate ? { workStartDate } : {}),
      ...(workEndDate ? { workEndDate } : {}),
      ...(memo ? { memo } : {}),
      ...(classCode ? { classCode } : {}),
    });
  }

  const totalNumber = Number(totalCents);
  if (!Number.isSafeInteger(totalNumber)) {
    throw new Error('Ledger total exceeds safe integer cents range');
  }

  return {
    format,
    sheetNames,
    sheetName,
    headerRowIndex,
    headers,
    mapping: {
      vendor: vendorCol,
      amount: amountCol,
      ...(dateCol ? { date: dateCol } : {}),
      ...(memoCol ? { memo: memoCol } : {}),
      ...(workStartCol ? { workStart: workStartCol } : {}),
      ...(workEndCol ? { workEnd: workEndCol } : {}),
      ...(classCodeCol ? { classCode: classCodeCol } : {}),
    },
    rows,
    skippedRows,
    rejectedRows,
    summary: {
      parsedCount: rows.length,
      skippedCount: skippedRows.length,
      rejectedCount: rejectedRows.length,
      totalCents: totalNumber,
      uniqueVendorCount: uniqueVendors.size,
    },
  };
}
