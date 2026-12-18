import { Bindings } from '../types/env';
import { parseCsvLedger } from '../parsers/csv';
import { normalizeName } from '../matching/normalize-name';
import { convertToMarkdown } from '../documents/convert';
import { bytesToBase64, inspectAndSplitPdf } from '../documents/pdf';
import { askClef, askClefImage } from '../ai/clef';
import {
  CLAIRIC_SCHEMA_VERSION,
  extractCoiWithClairic,
  extractPolicyWithClairic,
  triagePdfPage,
  type ClairicMediaInput,
} from '../ai/clairic';
import { AiBudgetExceededError } from '../ai/workers-ai';
import { CoiExtractionSchema, PolicyExtractionSchema, runStructuredExtraction } from '../ai/extraction';
import { determineCoverageStatus } from '../rules/coverage';
import { calculatePotentialExposure } from '../rules/exposure';

type Row = Record<string, any>;

export function normalizeDate(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  let date = value.trim();
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date);
  if (us) date = `${us[3]}-${us[1]!.padStart(2, '0')}-${us[2]!.padStart(2, '0')}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : undefined;
}

export function ledgerMapping(content: string) {
  const headers = content
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/, 1)[0]!
    .split(',')
    .map((h) => h.trim().replace(/^"|"$/g, '').toLowerCase());
  const pick = (names: string[]) => names.find((name) => headers.includes(name));
  const vendor = pick(['vendor', 'vendor name', 'payee', 'supplier', 'subcontractor', 'name']);
  const amount = pick(['amount', 'payment amount', 'amount paid', 'total', 'payment']);
  if (!vendor || !amount) throw new Error('CSV requires vendor and amount columns');
  const date = pick(['date', 'payment date', 'payment_date', 'transaction date']);
  const memo = pick(['memo', 'description', 'notes']);
  return { vendor, amount, ...(date ? { date } : {}), ...(memo ? { memo } : {}) };
}

async function id(key: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function rows(env: Bindings, sql: string, ...values: any[]): Promise<Row[]> {
  return (await env.AUDITSHOCK_DB.prepare(sql).bind(...values).all()).results as Row[];
}

export const MAX_LEDGER_ROWS = 1000;
export const MAX_AUDIT_PAYMENTS = 1000;
export const MAX_AUDIT_VENDORS = 200;
export const MAX_AUDIT_DOCUMENTS = 50;
export const MAX_DOCUMENT_TEXT = 100000;
// These are conservative routing gates, not measurements of extraction accuracy.
export const MIN_CLASSIFICATION_PROBABILITY = 0.8;
export const MIN_READABILITY_PROBABILITY = 0.9;
export const MANUAL_REVIEW_PROBABILITY_THRESHOLD = 0.1;
export const IMAGE_PLACEHOLDER_THRESHOLD = 0.5;

const SOURCE_LAYOUT_REVIEW_ERROR =
  'Source layout or classification is ambiguous. Review the original document and enter coverage manually from the source.';
const ENCRYPTED_PDF_REVIEW_ERROR =
  'PDF is password-protected or encrypted. Upload an unlocked PDF or enter coverage manually from the source.';
const PLACEHOLDER_REVIEW_ERROR =
  'Document appears to be a sample or placeholder form. Placeholder certificates cannot establish vendor coverage.';
const BUDGET_REVIEW_ERROR =
  'Per-audit AI budget limit reached. Review remaining pages manually from the original source.';

export async function assertWorkflowCurrent(env: Bindings, auditId: string, runId?: string) {
  if (!runId) return;
  const current = await rows(
    env,
    "SELECT id FROM audits WHERE id = ? AND workflow_id = ? AND status = 'PROCESSING'",
    auditId,
    runId
  );
  if (!current.length) throw new Error('Workflow superseded');
}

const field = (value: any) => value?.value;
const textField = (value: any) => (typeof field(value) === 'string' ? field(value) : null);

function isPdfDocument(doc: Row): boolean {
  return /\.pdf$/i.test(String(doc.original_filename ?? '')) || doc.mime_type === 'application/pdf';
}

function isImageDocument(doc: Row): boolean {
  return (
    /\.(png|jpe?g|webp)$/i.test(String(doc.original_filename ?? '')) ||
    /^image\/(png|jpeg|jpg|webp)$/i.test(String(doc.mime_type ?? ''))
  );
}

function imageContentType(doc: Row): string {
  const mime = String(doc.mime_type ?? '').toLowerCase();
  if (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp') return mime;
  const name = String(doc.original_filename ?? '').toLowerCase();
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

async function upsertDocumentPage(
  env: Bindings,
  params: {
    auditId: string;
    documentId: string;
    pageNumber: number;
    pageType: string;
    readableProb: number | null;
    placeholderProb: number | null;
    processingStatus: string;
    reviewError: string | null;
  }
) {
  const pageId = await id(`${params.documentId}:page:${params.pageNumber}`);
  await env.AUDITSHOCK_DB.prepare(
    `INSERT INTO document_pages
     (id, document_id, audit_id, page_number, page_type, readable_prob, placeholder_prob, processing_status, review_error)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(document_id, page_number) DO UPDATE SET
       page_type = excluded.page_type,
       readable_prob = excluded.readable_prob,
       placeholder_prob = excluded.placeholder_prob,
       processing_status = excluded.processing_status,
       review_error = excluded.review_error`
  )
    .bind(
      pageId,
      params.documentId,
      params.auditId,
      params.pageNumber,
      params.pageType,
      params.readableProb,
      params.placeholderProb,
      params.processingStatus,
      params.reviewError
    )
    .run();
}

async function extractAndPersistMediaPage(
  env: Bindings,
  auditId: string,
  docId: string,
  pageNumber: number,
  pageType: string,
  media: ClairicMediaInput,
  runId?: string
): Promise<{ extracted: boolean; reviewError: string | null }> {
  if (pageType === 'coi') {
    const extraction = await extractCoiWithClairic(env, auditId, docId, pageNumber, media);
    await assertWorkflowCurrent(env, auditId, runId);

    await env.AUDITSHOCK_DB.prepare(
      `INSERT OR IGNORE INTO document_facts
       (id, document_id, fact_type, value_json, extractor, confidence, confirmed_by_user)
       VALUES (?, ?, ?, ?, ?, NULL, 0)`
    )
      .bind(
        await id(`${docId}:p${pageNumber}:extraction`),
        docId,
        'coi',
        JSON.stringify({
          page_number: pageNumber,
          schema_version: CLAIRIC_SCHEMA_VERSION,
          model_id: extraction.modelId,
          truncated: extraction.truncated,
          needs_review_fields: extraction.needsReviewFields,
          field_confidence: extraction.fieldConfidence,
          answers: extraction.rawAnswers,
        }),
        extraction.modelId
      )
      .run();

    await env.AUDITSHOCK_DB.prepare(
      `INSERT OR IGNORE INTO coverage_records
       (id, audit_id, source_document_id, source_page_number, named_insured, normalized_named_insured,
        carrier, policy_number, effective_date, expiration_date, wc_section_present, wc_coverage_indicated,
        certificate_issue_date, extraction_confidence, field_confidence_json, extraction_model,
        extraction_version, is_placeholder, review_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 0, 'NEEDS_REVIEW')`
    )
      .bind(
        await id(`${docId}:p${pageNumber}:coverage:0`),
        auditId,
        docId,
        pageNumber,
        extraction.namedInsured,
        normalizeName(extraction.namedInsured),
        extraction.wcInsurerName,
        extraction.wcPolicyNumber,
        normalizeDate(extraction.wcEffectiveDate) ?? null,
        normalizeDate(extraction.wcExpirationDate) ?? null,
        extraction.wcSectionPresent ? 1 : 0,
        extraction.wcIndicated ? 1 : 0,
        normalizeDate(extraction.certificateIssueDate) ?? null,
        JSON.stringify(extraction.fieldConfidence),
        extraction.modelId,
        extraction.schemaVersion
      )
      .run();

    return {
      extracted: true,
      reviewError: extraction.truncated
        ? 'Page extraction was truncated. Verify all fields against the original document.'
        : null,
    };
  }

  if (pageType === 'wc_policy') {
    const extraction = await extractPolicyWithClairic(env, auditId, docId, pageNumber, media);
    await assertWorkflowCurrent(env, auditId, runId);

    await env.AUDITSHOCK_DB.prepare(
      `INSERT OR IGNORE INTO document_facts
       (id, document_id, fact_type, value_json, extractor, confidence, confirmed_by_user)
       VALUES (?, ?, ?, ?, ?, NULL, 0)`
    )
      .bind(
        await id(`${docId}:p${pageNumber}:extraction`),
        docId,
        'wc_policy',
        JSON.stringify({
          page_number: pageNumber,
          schema_version: CLAIRIC_SCHEMA_VERSION,
          model_id: extraction.modelId,
          truncated: extraction.truncated,
          fields: extraction.fields,
          answers: extraction.rawAnswers,
        }),
        extraction.modelId
      )
      .run();

    return {
      extracted: true,
      reviewError: extraction.truncated
        ? 'Policy page extraction was truncated. Verify dates against the original document.'
        : null,
    };
  }

  return { extracted: false, reviewError: null };
}

function summarizeDocumentKind(pageTypes: string[]): string {
  const priority = ['coi', 'audit_worksheet', 'wc_policy', 'endorsement', 'invoice'];
  for (const kind of priority) {
    if (pageTypes.includes(kind)) return kind;
  }
  return 'other';
}

async function processPdfWithClairic(
  env: Bindings,
  auditId: string,
  doc: Row,
  runId?: string
): Promise<void> {
  const object = await env.AUDITSHOCK_DOCS.get(doc.object_key);
  if (!object) throw new Error('PDF object is missing');
  const bytes = new Uint8Array(await object.arrayBuffer());

  let inspection;
  try {
    inspection = await inspectAndSplitPdf(bytes);
  } catch (error) {
    await assertWorkflowCurrent(env, auditId, runId);
    await env.AUDITSHOCK_DB.prepare(
      "UPDATE documents SET document_type = 'other', processing_status = 'NEEDS_REVIEW', review_error = ? WHERE id = ?"
    )
      .bind(
        error instanceof Error && error.message.includes('maximum')
          ? error.message
          : 'Unable to parse PDF structure. Review the original document manually.',
        doc.id
      )
      .run();
    return;
  }

  if (inspection.encrypted || inspection.pageCount === 0) {
    await assertWorkflowCurrent(env, auditId, runId);
    await env.AUDITSHOCK_DB.prepare(
      "UPDATE documents SET document_type = 'other', processing_status = 'NEEDS_REVIEW', review_error = ? WHERE id = ?"
    )
      .bind(
        inspection.encrypted ? ENCRYPTED_PDF_REVIEW_ERROR : 'PDF contains no readable pages.',
        doc.id
      )
      .run();
    return;
  }

  const detectedTypes: string[] = [];
  let extractedPages = 0;
  let lastError: string | null = null;
  let budgetHit = false;

  for (const page of inspection.pages) {
    await assertWorkflowCurrent(env, auditId, runId);
    if (budgetHit) {
      await upsertDocumentPage(env, {
        auditId,
        documentId: doc.id,
        pageNumber: page.pageNumber,
        pageType: 'other',
        readableProb: null,
        placeholderProb: null,
        processingStatus: 'NEEDS_REVIEW',
        reviewError: BUDGET_REVIEW_ERROR,
      });
      continue;
    }

    if (page.exceedsClairicLimit) {
      lastError = 'One or more PDF pages exceed the 4 MiB Workers AI limit. Review the original document manually.';
      await upsertDocumentPage(env, {
        auditId,
        documentId: doc.id,
        pageNumber: page.pageNumber,
        pageType: 'other',
        readableProb: null,
        placeholderProb: null,
        processingStatus: 'NEEDS_REVIEW',
        reviewError: lastError,
      });
      continue;
    }

    try {
      const base64 = bytesToBase64(page.bytes);
      const triage = await triagePdfPage(env, auditId, doc.id, page.pageNumber, base64);
      detectedTypes.push(triage.documentType);

      if (triage.isPlaceholder) {
        lastError = PLACEHOLDER_REVIEW_ERROR;
        await upsertDocumentPage(env, {
          auditId,
          documentId: doc.id,
          pageNumber: page.pageNumber,
          pageType: triage.documentType,
          readableProb: triage.readableProb,
          placeholderProb: triage.placeholderProb,
          processingStatus: 'NEEDS_REVIEW',
          reviewError: PLACEHOLDER_REVIEW_ERROR,
        });
        continue;
      }

      if (!triage.readableEnough || triage.documentType === 'other') {
        if (!triage.readableEnough) lastError = SOURCE_LAYOUT_REVIEW_ERROR;
        await upsertDocumentPage(env, {
          auditId,
          documentId: doc.id,
          pageNumber: page.pageNumber,
          pageType: triage.documentType,
          readableProb: triage.readableProb,
          placeholderProb: triage.placeholderProb,
          processingStatus: 'NEEDS_REVIEW',
          reviewError: !triage.readableEnough ? SOURCE_LAYOUT_REVIEW_ERROR : null,
        });
        continue;
      }

      const result = await extractAndPersistMediaPage(
        env,
        auditId,
        doc.id,
        page.pageNumber,
        triage.documentType,
        { kind: 'pdf', base64 },
        runId
      );
      if (result.extracted) extractedPages++;
      if (result.reviewError) lastError = result.reviewError;

      await upsertDocumentPage(env, {
        auditId,
        documentId: doc.id,
        pageNumber: page.pageNumber,
        pageType: triage.documentType,
        readableProb: triage.readableProb,
        placeholderProb: triage.placeholderProb,
        processingStatus: 'NEEDS_REVIEW',
        reviewError: result.reviewError,
      });
    } catch (error) {
      if (error instanceof AiBudgetExceededError) {
        budgetHit = true;
        lastError = BUDGET_REVIEW_ERROR;
      } else {
        lastError = 'Automatic extraction failed. Review the original document and enter coverage manually when applicable.';
      }
      await upsertDocumentPage(env, {
        auditId,
        documentId: doc.id,
        pageNumber: page.pageNumber,
        pageType: 'other',
        readableProb: null,
        placeholderProb: null,
        processingStatus: 'NEEDS_REVIEW',
        reviewError: lastError,
      });
    }
  }

  await assertWorkflowCurrent(env, auditId, runId);
  const docType = summarizeDocumentKind(detectedTypes);
  const docReviewError = budgetHit ? BUDGET_REVIEW_ERROR : extractedPages > 0 ? null : lastError;
  await env.AUDITSHOCK_DB.prepare(
    "UPDATE documents SET document_type = ?, processing_status = 'NEEDS_REVIEW', review_error = ? WHERE id = ?"
  )
    .bind(docType, docReviewError, doc.id)
    .run();
}

async function processImageWithClefAndClairic(
  env: Bindings,
  auditId: string,
  doc: Row,
  runId?: string
): Promise<void> {
  const object = await env.AUDITSHOCK_DOCS.get(doc.object_key);
  if (!object) throw new Error('Image object is missing');
  const bytes = new Uint8Array(await object.arrayBuffer());
  const contentType = imageContentType(doc);
  const base64 = bytesToBase64(bytes);

  let kind = 'other';
  let reviewError: string | null =
    'Automatic extraction failed. Review the original document and enter coverage manually when applicable.';

  try {
    const triage = await askClefImage(env, auditId, doc.id, {
      contentType,
      base64,
      filename: doc.original_filename,
    });
    const probabilities = triage?.document_type?.probabilities;
    const candidates =
      probabilities && typeof probabilities === 'object'
        ? Object.entries(probabilities)
            .filter(
              (entry): entry is [string, number] =>
                typeof entry[1] === 'number' &&
                Number.isFinite(entry[1]) &&
                entry[1] >= 0 &&
                entry[1] <= 1
            )
            .sort((a, b) => b[1] - a[1])
        : [];
    kind = (candidates[0]?.[1] ?? 0) >= MIN_CLASSIFICATION_PROBABILITY ? candidates[0]![0] : 'other';
    const readableProb = triage?.readable_enough?.p_yes ?? null;
    const placeholderProb = triage?.is_placeholder?.p_yes ?? null;
    const manualReview = triage?.needs_manual_review?.p_yes ?? 1;

    if (typeof placeholderProb === 'number' && placeholderProb >= IMAGE_PLACEHOLDER_THRESHOLD) {
      reviewError = PLACEHOLDER_REVIEW_ERROR;
    } else if (
      kind === 'other' ||
      typeof readableProb !== 'number' ||
      readableProb < MIN_READABILITY_PROBABILITY ||
      manualReview >= MANUAL_REVIEW_PROBABILITY_THRESHOLD
    ) {
      reviewError = SOURCE_LAYOUT_REVIEW_ERROR;
    } else {
      const result = await extractAndPersistMediaPage(
        env,
        auditId,
        doc.id,
        1,
        kind,
        { kind: 'image', contentType, base64 },
        runId
      );
      reviewError = result.reviewError;
    }

    await upsertDocumentPage(env, {
      auditId,
      documentId: doc.id,
      pageNumber: 1,
      pageType: kind,
      readableProb: typeof readableProb === 'number' ? readableProb : null,
      placeholderProb: typeof placeholderProb === 'number' ? placeholderProb : null,
      processingStatus: 'NEEDS_REVIEW',
      reviewError,
    });
  } catch (error) {
    reviewError =
      error instanceof AiBudgetExceededError
        ? BUDGET_REVIEW_ERROR
        : 'Automatic extraction failed. Review the original document and enter coverage manually when applicable.';
    await upsertDocumentPage(env, {
      auditId,
      documentId: doc.id,
      pageNumber: 1,
      pageType: kind,
      readableProb: null,
      placeholderProb: null,
      processingStatus: 'NEEDS_REVIEW',
      reviewError,
    });
  }

  await assertWorkflowCurrent(env, auditId, runId);
  await env.AUDITSHOCK_DB.prepare(
    "UPDATE documents SET document_type = ?, processing_status = 'NEEDS_REVIEW', review_error = ? WHERE id = ?"
  )
    .bind(kind, reviewError, doc.id)
    .run();
}

export async function processDocument(env: Bindings, auditId: string, doc: Row, runId?: string) {
  await assertWorkflowCurrent(env, auditId, runId);
  if (doc.processing_status === 'PROCESSED' || doc.processing_status === 'NEEDS_REVIEW') return;
  if (/\.csv$/i.test(doc.original_filename) || doc.mime_type === 'text/csv') {
    const object = await env.AUDITSHOCK_DOCS.get(doc.object_key);
    if (!object) throw new Error('Ledger object is missing');
    const content = (await object.text()).replace(/^\uFEFF/, '');
    const ledger = parseCsvLedger(content, ledgerMapping(content));
    if (!ledger.length) throw new Error('Ledger has no usable payments');
    if (ledger.length > MAX_LEDGER_ROWS) throw new Error('Ledger exceeds 1000 payment limit');
    const normalizedNames = ledger.map((payment) =>
      normalizeName(payment.vendorName).replace(/\s+/g, ' ').trim()
    );
    if (normalizedNames.some((name) => !name)) throw new Error('Ledger vendor has no usable business name');
    const existingVendors = await rows(
      env,
      'SELECT id, normalized_name FROM vendors WHERE audit_id = ? ORDER BY id',
      auditId
    );
    const vendorIds = new Map<string, string>();
    for (const vendor of existingVendors) {
      if (!vendorIds.has(vendor.normalized_name)) vendorIds.set(vendor.normalized_name, vendor.id);
    }
    if (new Set([...vendorIds.keys(), ...normalizedNames]).size > MAX_AUDIT_VENDORS) {
      throw new Error('Audit exceeds 200 vendor limit');
    }
    const otherPayments = await rows(
      env,
      'SELECT COUNT(*) AS count FROM payments WHERE audit_id = ? AND source_document_id <> ?',
      auditId,
      doc.id
    );
    if (Number(otherPayments[0]?.count ?? 0) + ledger.length > MAX_AUDIT_PAYMENTS) {
      throw new Error('Audit exceeds 1000 payment limit');
    }
    const statements = [];
    const paymentValues: any[][] = [];
    for (const [index, payment] of ledger.entries()) {
      const normalized = normalizedNames[index]!;
      let vendorId = vendorIds.get(normalized);
      if (!vendorId) {
        vendorId = await id(`${auditId}:vendor:${normalized}`);
        vendorIds.set(normalized, vendorId);
        statements.push(
          env.AUDITSHOCK_DB.prepare(
            'INSERT OR IGNORE INTO vendors (id,audit_id,canonical_name,normalized_name) VALUES (?,?,?,?)'
          ).bind(vendorId, auditId, payment.vendorName, normalized)
        );
      }
      paymentValues.push([
        await id(`${doc.id}:payment:${index}`),
        auditId,
        vendorId,
        doc.id,
        payment.vendorName,
        payment.amountCents,
        normalizeDate(payment.paymentDate) ?? null,
        payment.memo ?? null,
      ]);
    }
    for (let offset = 0; offset < paymentValues.length; offset += 10) {
      const values = paymentValues.slice(offset, offset + 10);
      statements.push(
        env.AUDITSHOCK_DB.prepare(
          `INSERT OR IGNORE INTO payments (id,audit_id,vendor_id,source_document_id,source_vendor_name,amount_cents,payment_date,memo) VALUES ${values.map(() => '(?,?,?,?,?,?,?,?)').join(',')}`
        ).bind(...values.flat())
      );
    }
    // Remove only unfinished imports after all validation. Processed documents skip above.
    await assertWorkflowCurrent(env, auditId, runId);
    await env.AUDITSHOCK_DB.prepare('DELETE FROM payments WHERE source_document_id = ? AND audit_id = ?')
      .bind(doc.id, auditId)
      .run();
    for (let offset = 0; offset < statements.length; offset += 100) {
      await assertWorkflowCurrent(env, auditId, runId);
      await env.AUDITSHOCK_DB.batch(statements.slice(offset, offset + 100));
    }
    await assertWorkflowCurrent(env, auditId, runId);
    await env.AUDITSHOCK_DB.prepare(
      "UPDATE documents SET document_type = 'vendor_ledger', processing_status = 'PROCESSED', review_error = NULL WHERE id = ?"
    )
      .bind(doc.id)
      .run();
    return;
  }

  // Native Cloudflare Workers AI visual/PDF extraction (Clairic + Clef) whenever raw media is present
  // and no pre-converted text fixture was explicitly supplied.
  if (!doc.markdown_object_key && isPdfDocument(doc)) {
    await processPdfWithClairic(env, auditId, doc, runId);
    return;
  }
  if (!doc.markdown_object_key && isImageDocument(doc)) {
    await processImageWithClefAndClairic(env, auditId, doc, runId);
    return;
  }

  // Text/Markdown fallback path (retained for .txt/.md files and benchmark comparison).
  const markdownKey =
    doc.markdown_object_key ??
    (await convertToMarkdown(env, auditId, doc.id, doc.object_key, doc.original_filename));
  const markdown = await env.AUDITSHOCK_DOCS.get(markdownKey);
  if (!markdown) throw new Error('Converted document is missing');
  const content = await markdown.text();
  if (!content.trim() || content.startsWith('[Mocked Markdown')) {
    throw new Error('Conversion did not produce real document content');
  }
  let kind = 'other';
  let reviewError =
    'Automatic extraction failed. Review the original document and enter coverage manually when applicable.';
  try {
    if (content.length > MAX_DOCUMENT_TEXT) throw new Error('Document exceeds 100000 character extraction limit');
    const classification = await askClef(env, auditId, doc.id, 'DOCUMENT_CLASSIFICATION', { content });
    const probabilities = classification?.document_type?.probabilities;
    const candidates =
      probabilities && typeof probabilities === 'object'
        ? Object.entries(probabilities)
            .filter(
              (entry): entry is [string, number] =>
                typeof entry[1] === 'number' &&
                Number.isFinite(entry[1]) &&
                entry[1] >= 0 &&
                entry[1] <= 1
            )
            .sort((a, b) => b[1] - a[1])
        : [];
    kind = (candidates[0]?.[1] ?? 0) >= MIN_CLASSIFICATION_PROBABILITY ? candidates[0]![0] : 'other';
    const readable = classification?.readable_enough?.p_yes;
    const manualReview = classification?.needs_manual_review?.p_yes;
    if (
      kind === 'other' ||
      typeof readable !== 'number' ||
      !Number.isFinite(readable) ||
      readable < MIN_READABILITY_PROBABILITY ||
      typeof manualReview !== 'number' ||
      !Number.isFinite(manualReview) ||
      manualReview >= MANUAL_REVIEW_PROBABILITY_THRESHOLD
    ) {
      reviewError = SOURCE_LAYOUT_REVIEW_ERROR;
      throw new Error('Source requires manual review');
    }
    if (kind === 'coi' || kind === 'wc_policy') {
      const extraction = await runStructuredExtraction(
        env,
        content,
        kind === 'coi' ? CoiExtractionSchema : PolicyExtractionSchema
      );
      await assertWorkflowCurrent(env, auditId, runId);
      await env.AUDITSHOCK_DB.prepare(
        'INSERT OR IGNORE INTO document_facts (id,document_id,fact_type,value_json,extractor,confidence,confirmed_by_user) VALUES (?,?,?,?,?,NULL,0)'
      )
        .bind(await id(`${doc.id}:extraction`), doc.id, kind, JSON.stringify(extraction), 'workers-ai')
        .run();
      if (kind === 'coi' && !extraction._validation_failed) {
        const wc = extraction.workers_comp,
          insured = textField(extraction.named_insured);
        await env.AUDITSHOCK_DB.prepare(
          'INSERT OR IGNORE INTO coverage_records (id,audit_id,source_document_id,named_insured,normalized_named_insured,carrier,policy_number,effective_date,expiration_date,wc_section_present,wc_coverage_indicated,certificate_issue_date,extraction_confidence,review_status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NULL,?)'
        )
          .bind(
            await id(`${doc.id}:coverage`),
            auditId,
            doc.id,
            insured,
            normalizeName(insured),
            textField(wc.insurer_name),
            textField(wc.policy_number),
            normalizeDate(field(wc.effective_date)) ?? null,
            normalizeDate(field(wc.expiration_date)) ?? null,
            field(wc.section_present) === true ? 1 : 0,
            field(wc.indicated) === true ? 1 : 0,
            normalizeDate(field(extraction.certificate_issue_date)) ?? null,
            'NEEDS_REVIEW'
          )
          .run();
      }
    }
    await assertWorkflowCurrent(env, auditId, runId);
    await env.AUDITSHOCK_DB.prepare(
      "UPDATE documents SET document_type = ?, processing_status = 'NEEDS_REVIEW', review_error = NULL WHERE id = ?"
    )
      .bind(kind, doc.id)
      .run();
  } catch (error) {
    if (error instanceof AiBudgetExceededError) reviewError = BUDGET_REVIEW_ERROR;
    await assertWorkflowCurrent(env, auditId, runId);
    await env.AUDITSHOCK_DB.prepare(
      "UPDATE documents SET document_type = ?, processing_status = 'NEEDS_REVIEW', review_error = ? WHERE id = ?"
    )
      .bind(kind, reviewError, doc.id)
      .run();
  }
}

export async function analyzeAudit(env: Bindings, auditId: string, runId?: string) {
  await assertWorkflowCurrent(env, auditId, runId);
  const audit = (await rows(env, 'SELECT * FROM audits WHERE id = ?', auditId))[0];
  if (!audit) throw new Error('Audit is missing');
  const payments = await rows(env, 'SELECT * FROM payments WHERE audit_id = ?', auditId);
  const vendors = (await rows(env, 'SELECT * FROM vendors WHERE audit_id = ?', auditId)).filter((vendor) =>
    payments.some((payment) => payment.vendor_id === vendor.id)
  );
  const coverage = await rows(
    env,
    "SELECT c.*, m.vendor_id FROM coverage_records c JOIN vendor_matches m ON m.coverage_record_id = c.id WHERE c.audit_id = ? AND m.audit_id = ? AND m.status = 'CONFIRMED' AND c.review_status = 'CONFIRMED' AND c.wc_coverage_indicated = 1 AND c.wc_section_present = 1",
    auditId,
    auditId
  );
  const candidates = await rows(env, 'SELECT * FROM coverage_records WHERE audit_id = ?', auditId);
  for (const vendor of vendors) {
    for (const candidate of candidates) {
      if (!vendor.normalized_name || vendor.normalized_name !== candidate.normalized_named_insured) continue;
      const existing = await rows(
        env,
        'SELECT id FROM vendor_matches WHERE audit_id = ? AND vendor_id = ? AND coverage_record_id = ?',
        auditId,
        vendor.id,
        candidate.id
      );
      if (existing.length) continue;
      await env.AUDITSHOCK_DB.prepare(
        'INSERT OR IGNORE INTO vendor_matches (id,audit_id,vendor_id,coverage_record_id,deterministic_score,status,reason_json) VALUES (?,?,?,?,1,?,?)'
      )
        .bind(
          await id(`${auditId}:match:${vendor.id}:${candidate.id}`),
          auditId,
          vendor.id,
          candidate.id,
          'NEEDS_REVIEW',
          JSON.stringify({ rule: 'NORMALIZED_NAME_EQUAL', requiresHumanConfirmation: true })
        )
        .run();
    }
  }
  const pending = await rows(
    env,
    "SELECT id FROM documents WHERE audit_id = ? AND processing_status <> 'PROCESSED'",
    auditId
  );
  const pendingCoverage = candidates.some(
    (c) => c.review_status !== 'CONFIRMED' && c.review_status !== 'REJECTED'
  );
  const reviewRequired = pending.length > 0 || pendingCoverage;
  const start = normalizeDate(audit.policy_period_start),
    end = normalizeDate(audit.policy_period_end);
  const validPolicyPeriod = Boolean(start && end && start <= end);
  const assumptionsReady = Boolean(
    audit.assumptions_confirmed_at &&
      audit.exposure_basis === 'FULL_VENDOR_PAYMENTS' &&
      Number.isSafeInteger(audit.wc_rate_micros_per_100) &&
      audit.wc_rate_micros_per_100 >= 0
  );
  let needsInput = !payments.length || !validPolicyPeriod || !assumptionsReady || reviewRequired;
  const statements = [];
  for (const vendor of vendors) {
    const ranges = coverage
      .filter(
        (c) =>
          c.vendor_id === vendor.id &&
          normalizeDate(c.effective_date) &&
          normalizeDate(c.expiration_date) &&
          c.effective_date <= c.expiration_date
      )
      .map((c) => ({ start: c.effective_date, end: c.expiration_date }));
    const evaluated = payments
      .filter((p) => p.vendor_id === vendor.id)
      .map((payment) => {
        const workStart = normalizeDate(payment.work_start_date),
          workEnd = normalizeDate(payment.work_end_date);
        if (!workStart || !workEnd || workStart > workEnd) {
          needsInput = true;
          return { amountCents: payment.amount_cents, coverageStatus: 'WORK_DATE_UNKNOWN' };
        }
        if (!validPolicyPeriod) {
          needsInput = true;
          return { amountCents: payment.amount_cents, coverageStatus: 'WORK_DATE_UNKNOWN' };
        }
        if (workEnd < start! || workStart > end!) {
          return {
            amountCents: payment.amount_cents,
            coverageStatus: 'OUTSIDE_AUDIT_PERIOD',
            userExcluded: true,
          };
        }
        if (workStart < start! || workEnd > end!) {
          needsInput = true;
          return { amountCents: payment.amount_cents, coverageStatus: 'SPANS_POLICY_BOUNDARY' };
        }
        return {
          amountCents: payment.amount_cents,
          coverageStatus: determineCoverageStatus({ start: workStart, end: workEnd }, ranges),
        };
      });
    const allDatesResolved = evaluated.every(
      (p) => p.coverageStatus !== 'WORK_DATE_UNKNOWN' && p.coverageStatus !== 'SPANS_POLICY_BOUNDARY'
    );
    const estimate =
      validPolicyPeriod && assumptionsReady && allDatesResolved && !reviewRequired
        ? calculatePotentialExposure(evaluated, {
            basis: 'FULL_VENDOR_PAYMENTS',
            wcRateMicrosPer100: audit.wc_rate_micros_per_100,
          })
        : null;
    const status =
      evaluated.length > 0 && evaluated.every((p) => p.coverageStatus === 'OUTSIDE_AUDIT_PERIOD')
        ? 'OUTSIDE_AUDIT_PERIOD'
        : evaluated.some((p) => p.coverageStatus === 'SPANS_POLICY_BOUNDARY')
          ? 'SPANS_POLICY_BOUNDARY'
          : evaluated.some((p) => p.coverageStatus === 'WORK_DATE_UNKNOWN')
            ? 'WORK_DATE_UNKNOWN'
            : evaluated.every(
                  (p) =>
                    p.coverageStatus === 'DOCUMENTED_FOR_PERIOD' ||
                    p.coverageStatus === 'OUTSIDE_AUDIT_PERIOD'
                )
              ? 'DOCUMENTED_FOR_PERIOD'
              : ranges.length
                ? 'DOCUMENTATION_GAP'
                : 'NO_MATCHING_COI';
    statements.push(
      env.AUDITSHOCK_DB.prepare(
        `INSERT INTO findings (id,audit_id,vendor_id,kind,severity,amount_cents,data_json) SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM audits WHERE id = ? AND (? IS NULL OR (workflow_id = ? AND status = 'PROCESSING'))) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,severity=excluded.severity,amount_cents=excluded.amount_cents,data_json=excluded.data_json`
      ).bind(
        await id(`${auditId}:finding:${vendor.id}`),
        auditId,
        vendor.id,
        status,
        status === 'DOCUMENTED_FOR_PERIOD' || status === 'OUTSIDE_AUDIT_PERIOD' ? 'INFO' : 'WARNING',
        estimate?.totalExposureCents ?? null,
        JSON.stringify({
          payments: evaluated,
          estimate,
          assumptionsConfirmed: assumptionsReady,
          reviewRequired,
        }),
        auditId,
        runId ?? null,
        runId ?? null
      )
    );
  }
  const status = needsInput ? 'NEEDS_INPUT' : 'COMPLETE';
  const inputsVersion = Number(audit.inputs_version ?? 1);
  statements.push(
    env.AUDITSHOCK_DB.prepare(
      `UPDATE audits SET status = ?, findings_inputs_version = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND (? IS NULL OR (workflow_id = ? AND status = 'PROCESSING'))`
    ).bind(status, inputsVersion, auditId, runId ?? null, runId ?? null)
  );
  await assertWorkflowCurrent(env, auditId, runId);
  for (let offset = 0; offset < statements.length; offset += 100) {
    await assertWorkflowCurrent(env, auditId, runId);
    await env.AUDITSHOCK_DB.batch(statements.slice(offset, offset + 100));
  }
  return { status, payments: payments.length, vendors: vendors.length };
}
