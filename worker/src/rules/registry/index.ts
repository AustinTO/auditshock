import { SC_RULES, type DomainRuleRecord, type RuleCalculationMode } from './sc';
import {
  US_JURISDICTIONS,
  buildRulesForJurisdiction,
  getJurisdictionProfile,
  type JurisdictionProfile,
  type JurisdictionRegime,
} from './us';

const RULES_BY_JURISDICTION = new Map<string, readonly DomainRuleRecord[]>();
for (const profile of US_JURISDICTIONS) {
  if (profile.code === 'SC') {
    RULES_BY_JURISDICTION.set('SC', SC_RULES);
  } else if (profile.supported) {
    RULES_BY_JURISDICTION.set(profile.code, buildRulesForJurisdiction(profile));
  }
}

export type RuleResolution =
  | { supported: true; rule: DomainRuleRecord; profile: JurisdictionProfile }
  | {
      supported: false;
      code: 'UNSUPPORTED_RULE_NEEDS_REVIEW';
      reason: string;
      profile: JurisdictionProfile | null;
    };

export function listSupportedJurisdictions(): JurisdictionProfile[] {
  return US_JURISDICTIONS.filter((j) => j.supported);
}

export function listAllJurisdictions(): readonly JurisdictionProfile[] {
  return US_JURISDICTIONS;
}

export function listJurisdictionRules(jurisdiction: string): DomainRuleRecord[] {
  const code = jurisdiction.trim().toUpperCase();
  return [...(RULES_BY_JURISDICTION.get(code) ?? [])];
}

/**
 * Resolves an APPROVED, effective-dated rule record for any of the 47 supported US private-market
 * jurisdictions (36 NCCI + 11 Independent Rating Bureaus).
 * Explicitly abstains (`UNSUPPORTED_RULE_NEEDS_REVIEW`) for the 4 monopolistic state-fund states
 * (ND, OH, WA, WY), unknown jurisdictions, out-of-range effective dates, or DRAFT/DEPRECATED rules.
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
      reason: 'Audit jurisdiction is not set. Select a US state before relying on rule calculations.',
      profile: null,
    };
  }

  const profile = getJurisdictionProfile(code);
  if (!profile) {
    return {
      supported: false,
      code: 'UNSUPPORTED_RULE_NEEDS_REVIEW',
      reason: `Jurisdiction "${code}" is not a recognized US jurisdiction in the AuditShock rule registry.`,
      profile: null,
    };
  }

  if (!profile.supported || profile.regime === 'MONOPOLISTIC_STATE_FUND') {
    return {
      supported: false,
      code: 'UNSUPPORTED_RULE_NEEDS_REVIEW',
      reason:
        profile.caveats[0] ||
        `${profile.name} (${profile.code}) is a monopolistic state-fund jurisdiction (${profile.bureauAcronym}). Private-market commercial WC audit reconstruction is not supported.`,
      profile,
    };
  }

  const rules = RULES_BY_JURISDICTION.get(code) ?? [];
  const matchingMode = rules.filter((r) => r.calculation_mode === mode);
  if (!matchingMode.length) {
    return {
      supported: false,
      code: 'UNSUPPORTED_RULE_NEEDS_REVIEW',
      reason: `Calculation mode "${mode}" has no registered rule for ${profile.name} (${code}).`,
      profile,
    };
  }

  const approved = matchingMode.filter((r) => r.status === 'APPROVED');
  if (!approved.length) {
    return {
      supported: false,
      code: 'UNSUPPORTED_RULE_NEEDS_REVIEW',
      reason: `Rule for ${profile.name} (${code}) / ${mode} is not APPROVED for production calculation (requires professional review).`,
      profile,
    };
  }

  if (!policyStartDate) {
    return { supported: true, rule: approved[0]!, profile };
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
      reason: `No approved ${profile.name} (${code}) rule is effective for policy start date ${policyStartDate}.`,
      profile,
    };
  }

  return { supported: true, rule: effective, profile };
}

export { US_JURISDICTIONS, getJurisdictionProfile };
export type { DomainRuleRecord, RuleCalculationMode, JurisdictionProfile, JurisdictionRegime };
