export type RuleStatus = 'DRAFT' | 'APPROVED' | 'DEPRECATED';

export type RuleCalculationMode =
  | 'FULL_VENDOR_PAYMENTS'
  | 'POLICY_BOUNDARY_REVIEW'
  | 'CONDITIONAL_LABOR_MATERIAL_SCENARIO';

export interface DomainRuleRecord {
  id: string;
  jurisdiction: string;
  effective_from: string;
  effective_to: string | null;
  status: RuleStatus;
  authority_source: string;
  authority_url: string;
  retrieved_at: string;
  reviewer: string | null;
  calculation_mode: RuleCalculationMode;
  description: string;
  limitations_notice: string;
}

/**
 * Static, versioned South Carolina workers' compensation premium-audit rule registry.
 * Deterministic code-reviewed rules replace RAG/Vectorize retrieval to eliminate drift.
 *
 * IMPORTANT: Rules marked DRAFT are strictly for conditional scenario modeling and
 * require qualified insurance professional sign-off before execution as APPROVED rules.
 */
export const SC_RULES: readonly DomainRuleRecord[] = [
  {
    id: 'sc-uninsured-sub-full-payment-v1',
    jurisdiction: 'SC',
    effective_from: '2020-01-01',
    effective_to: null,
    status: 'APPROVED',
    authority_source:
      'South Carolina Code of Laws § 42-1-400 & § 42-1-410 (Statutory Employer Liability); NCCI Basic Manual Rule 2-H (Subcontractors)',
    authority_url: 'https://www.scstatehouse.gov/code/t42c001.php',
    retrieved_at: '2026-12-17',
    reviewer: 'Baseline conservative rule — pending external SC CPCU/broker endorsement',
    calculation_mode: 'FULL_VENDOR_PAYMENTS',
    description:
      'When satisfactory documentary evidence of workers compensation coverage is absent for a subcontractor performing work in the policy period, conservative audit exposure defaults to 100% of vendor payments under the applicable trade classification rate.',
    limitations_notice:
      'A Certificate of Insurance (COI) is documentary support only and does not legally guarantee in-force coverage or carrier acceptance. Consult your broker or carrier auditor for binding determinations.',
  },
  {
    id: 'sc-policy-boundary-allocation-v1',
    jurisdiction: 'SC',
    effective_from: '2020-01-01',
    effective_to: null,
    status: 'APPROVED',
    authority_source: 'NCCI Basic Manual Policy Period & Remuneration Allocation Principles',
    authority_url: 'https://www.wcc.sc.gov/',
    retrieved_at: '2026-12-17',
    reviewer: 'Baseline conservative rule — pending external SC CPCU/broker endorsement',
    calculation_mode: 'POLICY_BOUNDARY_REVIEW',
    description:
      'Payments whose work performance dates span the policy inception or expiration boundary must not be auto-prorated silently; they require invoice or job-cost allocation review.',
    limitations_notice:
      'Verify exact dates worked from subcontractor invoices, lien waivers, or job logs before contesting boundary charges.',
  },
  {
    id: 'sc-conditional-labor-material-split-v1',
    jurisdiction: 'SC',
    effective_from: '2020-01-01',
    effective_to: null,
    status: 'DRAFT',
    authority_source:
      'NCCI Basic Manual Rule 2-H-2 (Subcontractor Remuneration — Labor vs. Materials/Equipment when itemized records exist)',
    authority_url: 'https://www.wcc.sc.gov/',
    retrieved_at: '2026-12-17',
    reviewer: null,
    calculation_mode: 'CONDITIONAL_LABOR_MATERIAL_SCENARIO',
    description:
      'Conditional scenario modeling only: where complete itemized invoices clearly separate materials/equipment from labor, an auditor may consider reduced labor-portion exposure subject to carrier and NCCI rule verification.',
    limitations_notice:
      'DRAFT RULE — Hypothetical scenario only. Carriers frequently default to full contract price or state minimum labor percentages without itemized invoices.',
  },
] as const;
