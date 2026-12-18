import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { ForensicAuditInput, ForensicReport } from '../analysis/forensics';
import { centsToMoney } from '../parsers/money';
import { buildDeterministicZip, type ZipInputFile } from './zip';

export interface ExportDocumentArtifact {
  id: string;
  original_filename: string;
  document_type: string;
  processing_status: string;
  bytes: Uint8Array;
}

export interface EvidencePacketInput {
  auditName: string;
  generatedAtIso: string;
  forensicInput: ForensicAuditInput;
  report: ForensicReport;
  documents: ExportDocumentArtifact[];
}

function toAsciiSafe(text: string): string {
  return text
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '*')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function formatMoney(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isSafeInteger(cents)) return 'Unknown';
  const sign = cents < 0 ? '-' : '';
  return `${sign}$${centsToMoney(Math.abs(cents))}`;
}

function escapeCsvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function sanitizeArchiveName(filename: string, index: number): string {
  const safe = filename.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || `document_${index + 1}`;
  return `${String(index + 1).padStart(2, '0')}_${safe}`;
}

function wrapLines(text: string, maxChars: number): string[] {
  const safe = toAsciiSafe(text).trim();
  if (!safe) return [''];
  const words = safe.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function buildReconciliationCsv(input: EvidencePacketInput): string {
  const vendorNames = new Map(input.forensicInput.vendors.map((v) => [v.id, v.canonical_name]));
  const headers = [
    'payment_id',
    'vendor_name',
    'amount_usd',
    'amount_cents',
    'payment_date',
    'work_start_date',
    'work_end_date',
    'class_code',
    'source_document_id',
  ];
  const lines = [headers.join(',')];
  for (const p of input.forensicInput.payments) {
    lines.push(
      [
        p.id,
        vendorNames.get(p.vendor_id) ?? p.vendor_id,
        centsToMoney(p.amount_cents),
        p.amount_cents,
        p.payment_date ?? '',
        p.work_start_date ?? '',
        p.work_end_date ?? '',
        p.vendor_class_code ?? '',
        p.source_document_id,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return `${lines.join('\n')}\n`;
}

export async function buildAuditSummaryPdf(
  input: EvidencePacketInput,
  evidenceIndex: Array<{ archivePath: string; originalFilename: string; docType: string; status: string }>
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(toAsciiSafe(`AuditShock Evidence Packet - ${input.auditName}`));
  pdf.setCreator('AuditShock 2.0');
  pdf.setCreationDate(new Date('2026-01-01T00:00:00Z'));
  pdf.setModificationDate(new Date('2026-01-01T00:00:00Z'));

  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 612;
  const pageHeight = 792;
  const margin = 48;
  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const ensureSpace = (neededHeight: number) => {
    if (y - neededHeight < margin) {
      page = pdf.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
  };

  const drawHeading = (title: string, size = 13) => {
    ensureSpace(size + 14);
    y -= 6;
    page.drawText(toAsciiSafe(title), {
      x: margin,
      y,
      size,
      font: fontBold,
      color: rgb(0.08, 0.14, 0.25),
    });
    y -= size + 6;
  };

  const drawText = (text: string, opts: { size?: number; bold?: boolean; indent?: number } = {}) => {
    const size = opts.size ?? 10;
    const indent = opts.indent ?? 0;
    const maxChars = Math.max(40, Math.floor((pageWidth - margin * 2 - indent) / (size * 0.54)));
    const lines = wrapLines(text, maxChars);
    for (const line of lines) {
      ensureSpace(size + 4);
      page.drawText(line, {
        x: margin + indent,
        y,
        size,
        font: opts.bold ? fontBold : fontRegular,
        color: rgb(0.15, 0.15, 0.18),
      });
      y -= size + 4;
    }
  };

  const jp = input.report.jurisdictionProfile;
  const jurisdictionLabel = jp
    ? `${jp.name} (${jp.code}) - ${jp.bureauAcronym} [${jp.regime}]`
    : input.report.jurisdiction;

  drawHeading(`AUDITSHOCK EVIDENCE PACKET: ${input.auditName}`, 16);
  drawText(
    `Jurisdiction: ${jurisdictionLabel} | Policy Period: ${input.forensicInput.audit.policy_period_start ?? 'Unset'} to ${input.forensicInput.audit.policy_period_end ?? 'Unset'}`,
    { size: 9 }
  );
  drawText(
    `Primary Rule: ${input.report.ruleStatus.primaryRuleId ?? 'UNSUPPORTED_RULE_NEEDS_REVIEW'} | Generated: ${input.generatedAtIso}`,
    { size: 9 }
  );
  y -= 4;

  drawHeading('1. Executive Exposure & Carrier Reconstruction Summary');
  const r = input.report.reconstruction;
  drawText(`Carrier Billed Exposure: ${formatMoney(r.carrierBilledExposureCents)}`, { indent: 8 });
  drawText(`Carrier Billed Premium: ${formatMoney(r.carrierBilledPremiumCents)}`, { indent: 8 });
  drawText(
    `Reconstructed Carrier Premium (${r.reconstructedCarrierWaterfall.modifierStatus}): ${formatMoney(r.reconstructedCarrierWaterfall.finalPremiumCents)}`,
    { indent: 8 }
  );
  drawText(
    `Reconstructed Ledger Uncovered Exposure: ${formatMoney(r.reconstructedLedgerWaterfall.totalExposureCents)}`,
    { indent: 8 }
  );
  drawText(
    `Reconstructed Ledger Premium (${r.reconstructedLedgerWaterfall.modifierStatus}): ${formatMoney(r.reconstructedLedgerWaterfall.finalPremiumCents)}`,
    { indent: 8 }
  );
  if (r.unexplainedCarrierMathDeltaCents !== 0) {
    drawText(
      `Unexplained Carrier Line Math Delta: ${formatMoney(r.unexplainedCarrierMathDeltaCents)}`,
      { indent: 8, bold: true }
    );
  }

  drawHeading('2. Ranked Recovery & Dispute Findings');
  if (!input.report.rankedRecoveryActions.length) {
    drawText('No quantified dollar discrepancies recorded yet.', { indent: 8 });
  } else {
    for (const [idx, finding] of input.report.rankedRecoveryActions.entries()) {
      drawText(
        `${idx + 1}. [${finding.tier}] ${finding.title} | Est. Impact: ${formatMoney(finding.impact_cents)} | Rule: ${finding.rule_id}`,
        { bold: true, indent: 6 }
      );
      drawText(`Action: ${finding.next_action}`, { indent: 16, size: 9 });
      drawText(`Trace: ${JSON.stringify(finding.calculation_trace)}`, { indent: 16, size: 8 });
    }
  }

  drawHeading('3. Unresolved Items & Open Questions');
  if (!input.report.unknownImpactActions.length) {
    drawText('None.', { indent: 8 });
  } else {
    for (const finding of input.report.unknownImpactActions) {
      drawText(`* [${finding.category}] ${finding.title} - ${finding.next_action}`, { indent: 8, size: 9 });
    }
  }

  drawHeading('4. Supporting Evidence Index');
  if (!evidenceIndex.length) {
    drawText('No supporting documents attached.', { indent: 8 });
  } else {
    for (const item of evidenceIndex) {
      drawText(`* ${item.archivePath} (${item.docType} / ${item.status})`, { indent: 8, size: 9 });
    }
  }

  drawHeading('5. Jurisdiction Notes, Limitations & Professional Review Notice');
  if (jp) {
    drawText(`Rating Bureau / Authority: ${jp.bureauName} (${jp.bureauUrl})`, { size: 9, bold: true });
  }
  for (const caveat of input.report.ruleStatus.caveats) {
    drawText(`* ${caveat}`, { size: 9, indent: 8 });
  }
  drawText(input.report.ruleStatus.limitationsNotice, { size: 9 });
  drawText(
    'This packet organizes documentary records and deterministic calculations under user-entered assumptions. It is not legal advice, does not independently establish insurance coverage, and is never auto-submitted to any insurance carrier.',
    { size: 9 }
  );

  return pdf.save({ useObjectStreams: false });
}

export async function buildEvidencePacketZip(input: EvidencePacketInput): Promise<Uint8Array> {
  const evidenceFiles: ZipInputFile[] = [];
  const evidenceIndex: Array<{
    archivePath: string;
    originalFilename: string;
    docType: string;
    status: string;
  }> = [];

  for (const [index, doc] of input.documents.entries()) {
    const archivePath = `02_Supporting_Evidence/${sanitizeArchiveName(doc.original_filename, index)}`;
    evidenceIndex.push({
      archivePath,
      originalFilename: doc.original_filename,
      docType: doc.document_type,
      status: doc.processing_status,
    });
    evidenceFiles.push({ name: archivePath, content: doc.bytes });
  }

  const summaryPdfBytes = await buildAuditSummaryPdf(input, evidenceIndex);
  const ledgerCsv = buildReconciliationCsv(input);

  return buildDeterministicZip([
    { name: '00_Audit_Summary.pdf', content: summaryPdfBytes },
    { name: '01_Reconciliation_Ledger.csv', content: ledgerCsv },
    ...evidenceFiles,
  ]);
}
