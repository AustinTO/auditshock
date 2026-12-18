import { SC_RULES, type DomainRuleRecord, type RuleCalculationMode } from './sc';

const ALL_RULES: readonly DomainRuleRecord[] = [...SC_RULES];

export type RuleResolution =
  | { supported: true; rule: DomainRuleRecord }
  | { supported: false; code: 'UNSUPPORTED_RULE_NEEDS_REVIEW'; reason: string };

export function listJurisdictionRules(jurisdiction: string): DomainRuleRecord[] {
  const code = jurisdiction.trim().toUpperCase();
  return ALL_RULES.filter((rule) => rule.jurisdiction === code);
}

/**
 * Resolves an APPROVED, effective-dated rule record for the requested jurisdiction,
 * reference date, and calculation mode. Unsupported jurisdictions, out-of-range dates,
 * or unapproved (DRAFT/DEPRECATED) rules explicitly abstain with UNSUPPORTED_RULE_NEEDS_REVIEW.
 */
export function resolveApplicableRule(
  jurisdiction: string | null | undefined,
  policyStartDate: string | null | undefined,
  mode: RuleCalculationMode
): RuleResolution {
  const code = (jurisdiction ?? '').trim().toUpperCase();
  if (!code) {
    return {
      supported: false,
      code: 'UNSUPPORTED_RULE_NEEDS_REVIEW',
      reason: 'Audit jurisdiction is not set. Select a supported jurisdiction (SC) before relying on rule calculations.',
    };
  }

  const matchingJurisdiction = ALL_RULES.filter((r) => r.jurisdiction === code);
  if (!matchingJurisdiction.length) {
    return {
      supported: false,
      code: 'UNSUPPORTED_RULE_NEEDS_REVIEW',
      reason: `Jurisdiction "${code}" does not have an approved AuditShock rule registry yet. Only South Carolina (SC) is currently supported.`,
    };
  }

  const matchingMode = matchingJurisdiction.filter((r) => r.calculation_mode === mode);
  if (!matchingMode.length) {
    return {
      supported: false,
      code: 'UNSUPPORTED_RULE_NEEDS_REVIEW',
      reason: `Calculation mode "${mode}" has no registered rule for ${code}.`,
    };
  }

  const approved = matchingMode.filter((r) => r.status === 'APPROVED');
  if (!approved.length) {
    return {
      supported: false,
      code: 'UNSUPPORTED_RULE_NEEDS_REVIEW',
      reason: `Rule for ${code} / ${mode} is not APPROVED for production calculation (requires professional review).`,
    };
  }

  if (!policyStartDate) {
    return { supported: true, rule: approved[0]! };
  }

  const effective = approved.find(
    (r) =>
      policyStartDate >= r.effective_from &&
      (r.effective_to === null || policyStartDate <= r.effective_to)
  );
  if (!effective) {
    return {
      supported: false,
      code: 'UNSUPPORTED_RULE_NEEDS_REVIEW',
      reason: `No approved ${code} rule is effective for policy start date ${policyStartDate}.`,
    };
  }

  return { supported: true, rule: effective };
}

export type { DomainRuleRecord, RuleCalculationMode };
