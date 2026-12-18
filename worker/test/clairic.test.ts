import { describe, it, expect, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { inspectAndSplitPdf } from '../src/documents/pdf';
import {
  extractCoiWithClairic,
  resolveClairicField,
  triagePdfPage,
  CLAIRIC_PDF_TRIAGE_FIELDS,
} from '../src/ai/clairic';
import {
  AiBudgetExceededError,
  MODEL_CLAIRIC,
  MODEL_CLAIRIC_FLASH,
  extractWorkersAiUsage,
  runWorkersAi,
} from '../src/ai/workers-ai';
import { processDocument } from '../src/analysis/audit';

function createMockDb(spentMicros = 0, workflowMode = 'PREP') {
  const writes: Array<{ sql: string; values: unknown[] }> = [];
  const db = {
    prepare: (sql: string) => ({
      values: [] as unknown[],
      bind(...values: unknown[]) {
        this.values = values;
        return this;
      },
      async first() {
        if (sql.includes('SUM(estimated_cost_micros)')) return { total: spentMicros };
        if (sql.includes('workflow_mode')) return { workflow_mode: workflowMode };
        return null;
      },
      async all() {
        return { results: [] };
      },
      async run() {
        writes.push({ sql, values: this.values });
        return { success: true };
      },
    }),
    batch: async (stmts: any[]) => Promise.all(stmts.map((s) => s.run())),
  };
  return { db, writes };
}

describe('Sprint 1: Native Workers AI (Clairic/Clef) + PDF splitting + Cost Ledger', () => {
  it('keeps PDF page triage strictly non-text so Clairic runs in 1 pass', () => {
    const fieldTypes = Object.values(CLAIRIC_PDF_TRIAGE_FIELDS).map((f) => f.type);
    expect(fieldTypes).not.toContain('text');
  });

  it('calculates micro-dollar cost accurately for Clairic, Clef, and DeepSeek cached tokens', () => {
    const flashUsage = extractWorkersAiUsage(MODEL_CLAIRIC_FLASH, {
      usage: { input_tokens: 100_000, passes: 1 },
    });
    expect(flashUsage).toEqual({
      passes: 1,
      inputTokens: 100_000,
      cachedInputTokens: 0,
      outputTokens: 0,
      estimatedCostMicros: 10_000, // $0.01
    });

    const clairicUsage = extractWorkersAiUsage(MODEL_CLAIRIC, {
      usage: { input_tokens: 500_000, passes: 5 },
    });
    expect(clairicUsage.estimatedCostMicros).toBe(120_000); // $0.12
    expect(clairicUsage.passes).toBe(5);
  });

  it('enforces per-audit AI budget caps before calling env.AI.run', async () => {
    const { db } = createMockDb(1_000_000, 'PREP');
    const run = vi.fn();
    await expect(
      runWorkersAi({ AI: { run }, AUDITSHOCK_DB: db } as any, {
        auditId: 'a1',
        stage: 'pdf_page_triage',
        modelId: MODEL_CLAIRIC_FLASH,
        payload: {},
      })
    ).rejects.toThrow(AiBudgetExceededError);
    expect(run).not.toHaveBeenCalled();
  });

  it('degrades individual low-confidence or high-p_null Clairic fields without discarding valid fields', async () => {
    expect(resolveClairicField<string>({ value: 'Good Co', p_null: 0.02, confidence: 0.96 }, 'string')).toEqual({
      value: 'Good Co',
      pNull: 0.02,
      confidence: 0.96,
      needsReview: false,
    });
    expect(resolveClairicField<string>({ value: 'Blurry Co', p_null: 0.65, confidence: 0.4 }, 'string')).toEqual({
      value: null,
      pNull: 0.65,
      confidence: 0.4,
      needsReview: true,
    });

    const { db, writes } = createMockDb();
    const run = vi.fn().mockResolvedValue({
      usage: { input_tokens: 10_000, passes: 5 },
      answers: {
        named_insured: { value: 'GHD Consulting Services Inc.', p_null: 0.01, confidence: 0.98 },
        certificate_holder: { value: 'Erie County Water Authority', p_null: 0.01, confidence: 0.97 },
        certificate_issue_date: { value: '2020-03-30', p_null: 0.02, confidence: 0.95 },
        wc_section_present: { value: true, p_null: 0.0, confidence: 0.99 },
        wc_indicated: { value: true, p_null: 0.01, confidence: 0.99 },
        wc_policy_number: { value: 'WC 0380936-04', p_null: 0.02, confidence: 0.94 },
        wc_effective_date: { value: '2019-07-01', p_null: 0.01, confidence: 0.97 },
        wc_expiration_date: { value: '2020-07-01', p_null: 0.01, confidence: 0.97 },
        wc_insurer_name: { value: 'Unclear Carrier', p_null: 0.72, confidence: 0.35 },
      },
    });
    const result = await extractCoiWithClairic(
      { AI: { run }, AUDITSHOCK_DB: db } as any,
      'audit-1',
      'doc-1',
      1,
      { kind: 'pdf', base64: 'JVBERi0=' }
    );
    expect(result.namedInsured).toBe('GHD Consulting Services Inc.');
    expect(result.wcInsurerName).toBeNull();
    expect(result.needsReviewFields).toEqual(['wc_insurer_name']);
    expect(writes.some((w) => w.sql.includes('INTO ai_usage_ledger'))).toBe(true);
  });

  it('splits a multi-page PDF into individual page slices and creates separate coverage records per COI page', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage([612, 792]);
    pdf.addPage([612, 792]);
    const pdfBytes = await pdf.save();

    const inspection = await inspectAndSplitPdf(pdfBytes);
    expect(inspection.encrypted).toBe(false);
    expect(inspection.pageCount).toBe(2);
    expect(inspection.pages).toHaveLength(2);

    const { db, writes } = createMockDb();
    const aiRun = vi
      .fn()
      // Page 1 triage: COI
      .mockResolvedValueOnce({
        usage: { input_tokens: 2000, passes: 1 },
        answers: {
          document_type: { value: 'coi', p_null: 0.01, confidence: 0.99 },
          readable_enough: { value: true, p_null: 0.01, confidence: 0.98 },
          is_placeholder: { value: false, p_null: 0.01, confidence: 0.98 },
          wc_section_present: { value: true, p_null: 0.01, confidence: 0.98 },
        },
      })
      // Page 1 extraction
      .mockResolvedValueOnce({
        usage: { input_tokens: 8000, passes: 5 },
        answers: {
          named_insured: { value: 'Smith Roofing LLC', p_null: 0.01, confidence: 0.99 },
          certificate_holder: { value: 'Apex GC', p_null: 0.01, confidence: 0.98 },
          certificate_issue_date: { value: '2026-01-15', p_null: 0.01, confidence: 0.99 },
          wc_section_present: { value: true, p_null: 0.0, confidence: 0.99 },
          wc_indicated: { value: true, p_null: 0.0, confidence: 0.99 },
          wc_policy_number: { value: 'WC-100', p_null: 0.01, confidence: 0.99 },
          wc_effective_date: { value: '2026-01-01', p_null: 0.01, confidence: 0.99 },
          wc_expiration_date: { value: '2026-12-31', p_null: 0.01, confidence: 0.99 },
          wc_insurer_name: { value: 'Travelers', p_null: 0.01, confidence: 0.99 },
        },
      })
      // Page 2 triage: placeholder COI -> must NOT extract or persist coverage
      .mockResolvedValueOnce({
        usage: { input_tokens: 2000, passes: 1 },
        answers: {
          document_type: { value: 'coi', p_null: 0.01, confidence: 0.99 },
          readable_enough: { value: true, p_null: 0.01, confidence: 0.98 },
          is_placeholder: { value: true, p_null: 0.01, confidence: 0.95 },
          wc_section_present: { value: true, p_null: 0.01, confidence: 0.98 },
        },
      });

    const env = {
      AI: { run: aiRun },
      AUDITSHOCK_DB: db,
      AUDITSHOCK_DOCS: {
        get: async () => ({ arrayBuffer: async () => pdfBytes.slice().buffer }),
      },
    } as any;

    await processDocument(env, 'audit-1', {
      id: 'bundle-doc',
      original_filename: 'bundled-cois.pdf',
      mime_type: 'application/pdf',
      object_key: 'bundle-key',
      processing_status: 'UPLOADED',
      markdown_object_key: null,
    });

    expect(aiRun).toHaveBeenCalledTimes(3);
    expect(writes.filter((w) => w.sql.includes('INTO document_pages'))).toHaveLength(2);
    expect(writes.filter((w) => w.sql.includes('INTO coverage_records'))).toHaveLength(1);
    expect(writes.filter((w) => w.sql.includes('INTO ai_usage_ledger'))).toHaveLength(3);
  });

  it('triagePdfPage uses @cf/cloudflare/clairic-flash with raw PDF documents[]', async () => {
    const { db } = createMockDb();
    const run = vi.fn().mockResolvedValue({
      usage: { input_tokens: 1500, passes: 1 },
      answers: {
        document_type: { value: 'coi', p_null: 0.01, confidence: 0.99 },
        readable_enough: { value: true, p_null: 0.01, confidence: 0.97 },
        is_placeholder: { value: false, p_null: 0.01, confidence: 0.99 },
        wc_section_present: { value: true, p_null: 0.01, confidence: 0.99 },
      },
    });
    const result = await triagePdfPage({ AI: { run }, AUDITSHOCK_DB: db } as any, 'a1', 'd1', 1, 'JVBERi0=');
    expect(run.mock.calls[0]![0]).toBe(MODEL_CLAIRIC_FLASH);
    expect(run.mock.calls[0]![1]).toMatchObject({
      model: 'clairic-flash',
      documents: [{ content_type: 'application/pdf', base64: 'JVBERi0=' }],
    });
    expect(result.documentType).toBe('coi');
    expect(result.readableEnough).toBe(true);
    expect(result.isPlaceholder).toBe(false);
  });
});
