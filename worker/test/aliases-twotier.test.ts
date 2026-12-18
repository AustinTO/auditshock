import { describe, it, expect, vi } from 'vitest';
import { computeCandidateSimilarity, suggestCandidateVendorMatches } from '../src/matching/aliases';
import { analyzeAudit } from '../src/analysis/audit';
import { MODEL_CLEF_2, MODEL_CLEF_FLASH } from '../src/ai/workers-ai';

describe('Sprint 2: Candidate Alias Matching & Two-Tier Estimation', () => {
  it('scores deterministic token/DBA similarity and escalates borderline pairs to Clef-2 without auto-confirming', async () => {
    expect(computeCandidateSimilarity('smith roofing', 'smith roofing')).toBe(1.0);
    expect(computeCandidateSimilarity('smith roofing', 'smith roofing and siding')).toBe(0.82);

    const writes: Array<{ sql: string; values: unknown[] }> = [];
    const aiRun = vi
      .fn()
      // First call: clef-flash returns borderline 0.65 -> triggers clef-2 escalation
      .mockResolvedValueOnce({
        usage: { input_tokens: 500 },
        answers: {
          same_business: { noul: 0.65 },
          match_strength: 3,
          primary_reason: { probabilities: { dba_or_alias: 0.8 } },
        },
      })
      // Second call: clef-2 returns 0.96 -> STILL MUST BE NEEDS_REVIEW (never auto-confirmed!)
      .mockResolvedValueOnce({
        usage: { input_tokens: 500 },
        answers: {
          same_business: { noul: 0.96 },
          match_strength: 5,
          primary_reason: { probabilities: { dba_or_alias: 0.95 } },
        },
      });

    const db = {
      prepare: (sql: string) => ({
        values: [] as unknown[],
        bind(...values: unknown[]) {
          this.values = values;
          return this;
        },
        async first() {
          return sql.includes('SUM(estimated_cost_micros)') ? { total: 0 } : null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          writes.push({ sql, values: this.values });
          return { success: true };
        },
      }),
    };

    await suggestCandidateVendorMatches(
      { AI: { run: aiRun }, AUDITSHOCK_DB: db } as any,
      'audit-1',
      [{ id: 'v1', canonical_name: 'Smith Roofing LLC', normalized_name: 'smith roofing' }],
      [],
      [
        {
          id: 'cov-1',
          source_document_id: 'doc-1',
          named_insured: 'Smith Roofing & Siding Inc',
          normalized_named_insured: 'smith roofing and siding',
        },
      ]
    );

    expect(aiRun).toHaveBeenCalledTimes(2);
    expect(aiRun.mock.calls[0]![0]).toBe(MODEL_CLEF_FLASH);
    expect(aiRun.mock.calls[1]![0]).toBe(MODEL_CLEF_2);

    const matchInsert = writes.find((w) => w.sql.includes('INTO vendor_matches'));
    expect(matchInsert).toBeTruthy();
    expect(matchInsert!.sql).toContain("'NEEDS_REVIEW'");
    const reason = JSON.parse(String(matchInsert!.values.at(-1)));
    expect(reason.rule).toBe('CLEF_2_CANDIDATE');
    expect(reason.requiresHumanConfirmation).toBe(true);
  });

  it('computes Tier 1 Preliminary Proxy exposure immediately while keeping Tier 2 Verified estimate null until work dates are confirmed', async () => {
    const writes: Array<{ sql: string; values: unknown[] }> = [];
    const db = {
      prepare: (sql: string) => ({
        values: [] as unknown[],
        bind(...values: unknown[]) {
          this.values = values;
          return this;
        },
        async first() {
          return null;
        },
        async all() {
          if (sql === 'SELECT * FROM audits WHERE id = ?') {
            return {
              results: [
                {
                  id: 'a1',
                  inputs_version: 2,
                  policy_period_start: '2026-01-01',
                  policy_period_end: '2026-12-31',
                  exposure_basis: 'FULL_VENDOR_PAYMENTS',
                  wc_rate_micros_per_100: 5000000, // $5/$100
                  assumptions_confirmed_at: null,
                },
              ],
            };
          }
          if (sql.startsWith('SELECT * FROM payments')) {
            return {
              results: [
                {
                  id: 'p1',
                  vendor_id: 'v1',
                  amount_cents: 100000,
                  payment_date: '2026-06-15',
                  work_start_date: null,
                  work_end_date: null,
                },
                {
                  id: 'p2',
                  vendor_id: 'v1',
                  amount_cents: 50000,
                  payment_date: '2025-11-01', // outside 2026 policy period -> excluded in Tier 1 proxy
                  work_start_date: null,
                  work_end_date: null,
                },
              ],
            };
          }
          if (sql.startsWith('SELECT * FROM vendors')) {
            return { results: [{ id: 'v1', canonical_name: 'Acme', normalized_name: 'acme' }] };
          }
          return { results: [] };
        },
        async run() {
          writes.push({ sql, values: this.values });
          return { success: true };
        },
      }),
      batch: async (stmts: any[]) => Promise.all(stmts.map((s) => s.run())),
    };

    const result = await analyzeAudit({ AUDITSHOCK_DB: db } as any, 'a1');
    expect(result.status).toBe('NEEDS_INPUT');

    const findingWrite = writes.find((w) => w.sql.includes('INTO findings'));
    expect(findingWrite).toBeTruthy();
    expect(findingWrite!.values[5]).toBeNull(); // Verified amount_cents stays null

    const details = JSON.parse(String(findingWrite!.values[6]));
    expect(details.tier).toBe('PRELIMINARY_PROXY');
    expect(details.estimate).toBeNull();
    expect(details.preliminaryEstimate).toMatchObject({
      tier: 'PRELIMINARY_PROXY',
      unverified: true,
      totalExposureCents: 100000,
      estimatedPremiumImpactCents: 5000,
      usedPaymentDateProxyCount: 2,
    });
    expect(details.preliminaryEstimate.assumptions).toContain('PAYMENT_DATE_PROXY_UNVERIFIED');
  });
});
