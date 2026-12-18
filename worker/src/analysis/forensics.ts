import { normalizeName } from '../matching/normalize-name';
import { determineCoverageStatus } from '../rules/coverage';
import {
  calculateManualPremiumCents,
  calculateMultiRateWaterfall,
  type ClassExposureLine,
  type MultiRateWaterfallResult,
  type PolicyModifierInput,
} from '../rules/exposure';
import {
  getJurisdictionProfile,
  resolveApplicableRule,
  type JurisdictionProfile,
} from '../rules/registry';

export type ForensicFindingCategory =
  | 'MISSING_COI'
  | 'COVERAGE_GAP'
  | 'SPANS_POLICY_BOUNDARY'
  | 'BILL_MATH_MISMATCH'
  | 'DUPLICATE_CARRIER_CHARGE'
  | 'RATE_MISMATCH'
  | 'OUT_OF_PERIOD_CHARGE'
  | 'UNCONFIRMED_WORK_DATES'
  | 'AMBIGUOUS_VENDOR_ALIAS'
  | 'UNSUPPORTED_RULE_NEEDS_REVIEW';

export interface EvidenceRef {
  document_id?: string | null | undefined;
  page?: number | null | undefined;
  row_id?: string | null | undefined;
  excerpt?: string | null | undefined;
}

export interface ForensicFinding {
  id: string;
  tier: 'PRELIMINARY_PROXY' | 'VERIFIED';
  category: ForensicFindingCategory;
  severity: 'HIGH' | 'MEDIUM' | 'INFO';
  vendor_id: string | null;
  vendor_name: string | null;
  title: string;
  evidence_refs: EvidenceRef[];
  rule_id: string;
  calculation_trace: Record<string, unknown>;
  impact_cents: number | null;
  effort: 'LOW' | 'MEDIUM' | 'HIGH';
  assumptions: string[];
  next_action: string;
}

export interface ForensicAuditInput {
  audit: {
    id: string;
    jurisdiction?: string | null;
    policy_period_start?: string | null;
    policy_period_end?: string | null;
    exposure_basis?: string | null;
    wc_rate_micros_per_100?: number | null;
    assumptions_confirmed_at?: string | null;
  };
  vendors: Array<{
    id: string;
    canonical_name: string;
    normalized_name: string;
  }>;
  payments: Array<{
    id: string;
    vendor_id: string;
    source_document_id: string;
    amount_cents: number;
    payment_date?: string | null;
    work_start_date?: string | null;
    work_end_date?: string | null;
    vendor_class_code?: string | null;
  }>;
  confirmedCoverages: Array<{
    vendor_id: string;
    source_document_id: string;
    source_page_number?: number | null;
    effective_date: string;
    expiration_date: string;
  }>;
  pendingMatches: Array<{
    vendor_id: string;
    coverage_record_id: string;
    deterministic_score?: number | null;
    clef_probability?: number | null;
  }>;
  classRates: Array<{
    class_code: string;
    description?: string | null;
    rate_micros_per_100: number;
    confirmed_by_user: number;
  }>;
  modifiers: PolicyModifierInput[];
  carrierLines: Array<{
    id: string;
    source_document_id?: string | null;
    source_page_number?: number | null;
    vendor_id?: string | null;
    raw_label: string;
    class_code?: string | null;
    work_start_date?: string | null;
    work_end_date?: string | null;
    billed_exposure_cents: number;
    billed_rate_micros_per_100?: number | null;
    billed_premium_cents?: number | null;
    review_status?: string;
  }>;
}

export interface CarrierReconstructionSummary {
  carrierBilledExposureCents: number;
  carrierBilledPremiumCents: number;
  reconstructedCarrierWaterfall: MultiRateWaterfallResult;
  reconstructedLedgerWaterfall: MultiRateWaterfallResult;
  unexplainedCarrierMathDeltaCents: number;
  billVsLedgerExposureDeltaCents: number;
}

export interface ForensicReport {
  jurisdiction: string;
  jurisdictionProfile: JurisdictionProfile | null;
  ruleStatus: {
    primaryRuleId: string | null;
    supported: boolean;
    limitationsNotice: string;
    caveats: string[];
  };
  reconstruction: CarrierReconstructionSummary;
  findings: ForensicFinding[];
  rankedRecoveryActions: ForensicFinding[];
  unknownImpactActions: ForensicFinding[];
}

function isIsoDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function effortWeight(effort: ForensicFinding['effort']): number {
  if (effort === 'LOW') return 1;
  if (effort === 'MEDIUM') return 2;
  return 3;
}

/**
 * Ranks findings by (plausible incremental impact DESC, evidence effort ASC),
 * separating items whose dollar impact cannot be quantified yet.
 */
export function rankRecoveryActions(findings: ForensicFinding[]): {
  rankedRecoveryActions: ForensicFinding[];
  unknownImpactActions: ForensicFinding[];
} {
  const actionable = findings.filter((f) => f.severity !== 'INFO');
  const quantified = actionable
    .filter((f) => f.impact_cents !== null && f.impact_cents > 0)
    .sort((a, b) => {
      const impactDiff = (b.impact_cents ?? 0) - (a.impact_cents ?? 0);
      if (impactDiff !== 0) return impactDiff;
      return effortWeight(a.effort) - effortWeight(b.effort);
    });

  const unknownImpactActions = actionable
    .filter((f) => f.impact_cents === null || f.impact_cents <= 0)
    .sort((a, b) => effortWeight(a.effort) - effortWeight(b.effort));

  return { rankedRecoveryActions: quantified, unknownImpactActions };
}

/**
 * Deterministic forensic engine:
 * - Resolves approved US jurisdiction rules (47 private-market states: 36 NCCI + 11 Independent Bureaus;
 *   explicitly abstains on the 4 monopolistic state-fund states ND/OH/WA/WY).
 * - Reconstructs carrier charge lines and compares billed vs. reconstructed totals.
 * - Flags bill math mismatches, duplicate carrier charges, rate mismatches, out-of-period charges,
 *   missing COIs, coverage gaps, policy boundary work, unconfirmed dates, and ambiguous aliases.
 */
export function buildForensicReport(input: ForensicAuditInput): ForensicReport {
  const jurisdiction = (input.audit.jurisdiction ?? 'SC').trim().toUpperCase();
  const jurisdictionProfile = getJurisdictionProfile(jurisdiction);
  const policyStart = isIsoDate(input.audit.policy_period_start)
    ? input.audit.policy_period_start
    : null;
  const policyEnd = isIsoDate(input.audit.policy_period_end)
    ? input.audit.policy_period_end
    : null;
  const validPolicyPeriod = Boolean(policyStart && policyEnd && policyStart <= policyEnd);

  const primaryRuleRes = resolveApplicableRule(jurisdiction, policyStart, 'FULL_VENDOR_PAYMENTS');
  const boundaryRuleRes = resolveApplicableRule(jurisdiction, policyStart, 'POLICY_BOUNDARY_REVIEW');

  const findings: ForensicFinding[] = [];
  const defaultRate =
    Number.isSafeInteger(input.audit.wc_rate_micros_per_100) &&
    (input.audit.wc_rate_micros_per_100 ?? -1) >= 0
      ? input.audit.wc_rate_micros_per_100!
      : null;

  const rateByClass = new Map<string, { rate: number; confirmed: boolean }>();
  for (const cr of input.classRates) {
    rateByClass.set(cr.class_code.trim().toUpperCase(), {
      rate: cr.rate_micros_per_100,
      confirmed: cr.confirmed_by_user === 1,
    });
  }

  const resolveRateForClass = (
    classCode: string | null | undefined
  ): { rate: number | null; source: string } => {
    const key = (classCode ?? '').trim().toUpperCase();
    if (key && rateByClass.has(key)) {
      return { rate: rateByClass.get(key)!.rate, source: `CLASS_RATE_${key}` };
    }
    if (defaultRate !== null) {
      return { rate: defaultRate, source: 'AUDIT_DEFAULT_RATE' };
    }
    return { rate: null, source: 'RATE_UNKNOWN' };
  };

  if (!primaryRuleRes.supported) {
    findings.push({
      id: `rule:unsupported:${jurisdiction}`,
      tier: 'PRELIMINARY_PROXY',
      category: 'UNSUPPORTED_RULE_NEEDS_REVIEW',
      severity: 'HIGH',
      vendor_id: null,
      vendor_name: null,
      title: `Unsupported jurisdiction or rule (${jurisdictionProfile ? `${jurisdictionProfile.name} / ${jurisdiction}` : jurisdiction})`,
      evidence_refs: [],
      rule_id: 'UNSUPPORTED_RULE_NEEDS_REVIEW',
      calculation_trace: {
        jurisdiction,
        regime: jurisdictionProfile?.regime ?? 'UNKNOWN',
        bureau: jurisdictionProfile?.bureauAcronym ?? null,
        policyStart,
        reason: primaryRuleRes.reason,
      },
      impact_cents: null,
      effort: 'HIGH',
      assumptions: ['RULE_ABSTENTION'],
      next_action: primaryRuleRes.reason,
    });
  }

  const primaryRuleId = primaryRuleRes.supported
    ? primaryRuleRes.rule.id
    : 'UNSUPPORTED_RULE_NEEDS_REVIEW';
  const boundaryRuleId = boundaryRuleRes.supported
    ? boundaryRuleRes.rule.id
    : 'UNSUPPORTED_RULE_NEEDS_REVIEW';

  const vendorById = new Map(input.vendors.map((v) => [v.id, v]));

  // 1. Carrier Worksheet Reconstruction & Carrier Line Discrepancies
  let carrierBilledExposure = 0n;
  let carrierBilledPremium = 0n;
  const carrierClassLines: ClassExposureLine[] = [];
  const seenCarrierSignatures = new Map<string, string>();

  for (const line of input.carrierLines) {
    carrierBilledExposure += BigInt(line.billed_exposure_cents);
    if (line.billed_premium_cents !== null && line.billed_premium_cents !== undefined) {
      carrierBilledPremium += BigInt(line.billed_premium_cents);
    }

    const vendor = line.vendor_id ? vendorById.get(line.vendor_id) : undefined;
    const classKey = (line.class_code ?? 'UNCLASSIFIED').trim().toUpperCase() || 'UNCLASSIFIED';
    const scheduledRate = line.class_code ? rateByClass.get(classKey) : undefined;
    const effectiveLineRate = line.billed_rate_micros_per_100 ?? scheduledRate?.rate ?? defaultRate ?? 0;

    carrierClassLines.push({
      classCode: classKey,
      exposureCents: line.billed_exposure_cents,
      rateMicrosPer100: effectiveLineRate,
    });

    const ref: EvidenceRef = {
      document_id: line.source_document_id ?? null,
      page: line.source_page_number ?? null,
      row_id: line.id,
      excerpt: line.raw_label,
    };

    const dupSignature = [
      line.vendor_id ?? normalizeName(line.raw_label),
      classKey,
      line.billed_exposure_cents,
      line.work_start_date ?? '',
      line.work_end_date ?? '',
    ].join('|');

    if (seenCarrierSignatures.has(dupSignature) && line.billed_exposure_cents > 0) {
      const impact =
        line.billed_premium_cents ??
        (effectiveLineRate > 0
          ? calculateManualPremiumCents(line.billed_exposure_cents, effectiveLineRate)
          : null);
      findings.push({
        id: `carrier:duplicate:${line.id}`,
        tier: line.review_status === 'CONFIRMED' ? 'VERIFIED' : 'PRELIMINARY_PROXY',
        category: 'DUPLICATE_CARRIER_CHARGE',
        severity: 'HIGH',
        vendor_id: line.vendor_id ?? null,
        vendor_name: vendor?.canonical_name ?? line.raw_label,
        title: `Duplicate carrier charge line for ${vendor?.canonical_name ?? line.raw_label}`,
        evidence_refs: [ref, { row_id: seenCarrierSignatures.get(dupSignature)! }],
        rule_id: primaryRuleId,
        calculation_trace: {
          duplicate_of_line_id: seenCarrierSignatures.get(dupSignature),
          billed_exposure_cents: line.billed_exposure_cents,
          billed_premium_cents: line.billed_premium_cents ?? null,
        },
        impact_cents: impact,
        effort: 'LOW',
        assumptions: ['PRE_MODIFIER_LINE_IMPACT'],
        next_action: `Request removal of duplicate worksheet line "${line.raw_label}" from carrier auditor.`,
      });
    } else {
      seenCarrierSignatures.set(dupSignature, line.id);
    }

    if (
      line.billed_rate_micros_per_100 !== null &&
      line.billed_rate_micros_per_100 !== undefined &&
      line.billed_premium_cents !== null &&
      line.billed_premium_cents !== undefined
    ) {
      const expected = calculateManualPremiumCents(
        line.billed_exposure_cents,
        line.billed_rate_micros_per_100
      );
      const delta = line.billed_premium_cents - expected;
      if (Math.abs(delta) > 1) {
        findings.push({
          id: `carrier:math:${line.id}`,
          tier: line.review_status === 'CONFIRMED' ? 'VERIFIED' : 'PRELIMINARY_PROXY',
          category: 'BILL_MATH_MISMATCH',
          severity: 'HIGH',
          vendor_id: line.vendor_id ?? null,
          vendor_name: vendor?.canonical_name ?? line.raw_label,
          title: `Carrier line math discrepancy on "${line.raw_label}"`,
          evidence_refs: [ref],
          rule_id: primaryRuleId,
          calculation_trace: {
            billed_exposure_cents: line.billed_exposure_cents,
            billed_rate_micros_per_100: line.billed_rate_micros_per_100,
            expected_manual_premium_cents: expected,
            billed_premium_cents: line.billed_premium_cents,
            delta_cents: delta,
          },
          impact_cents: delta > 0 ? delta : null,
          effort: 'LOW',
          assumptions: ['EXACT_CENTS_MANUAL_ARITHMETIC'],
          next_action: `Flag arithmetic mismatch on "${line.raw_label}" (billed ${line.billed_premium_cents}c vs calculated ${expected}c).`,
        });
      }
    }

    if (
      scheduledRate &&
      line.billed_rate_micros_per_100 !== null &&
      line.billed_rate_micros_per_100 !== undefined &&
      line.billed_rate_micros_per_100 !== scheduledRate.rate
    ) {
      const billedAtCarrierRate = calculateManualPremiumCents(
        line.billed_exposure_cents,
        line.billed_rate_micros_per_100
      );
      const expectedAtPolicyRate = calculateManualPremiumCents(
        line.billed_exposure_cents,
        scheduledRate.rate
      );
      const overcharge = billedAtCarrierRate - expectedAtPolicyRate;
      findings.push({
        id: `carrier:rate:${line.id}`,
        tier: scheduledRate.confirmed && line.review_status === 'CONFIRMED' ? 'VERIFIED' : 'PRELIMINARY_PROXY',
        category: 'RATE_MISMATCH',
        severity: overcharge > 0 ? 'HIGH' : 'MEDIUM',
        vendor_id: line.vendor_id ?? null,
        vendor_name: vendor?.canonical_name ?? line.raw_label,
        title: `Rate mismatch on class ${classKey} for "${line.raw_label}"`,
        evidence_refs: [ref],
        rule_id: primaryRuleId,
        calculation_trace: {
          class_code: classKey,
          billed_rate_micros_per_100: line.billed_rate_micros_per_100,
          policy_rate_micros_per_100: scheduledRate.rate,
          exposure_cents: line.billed_exposure_cents,
          overcharge_cents: overcharge,
        },
        impact_cents: overcharge > 0 ? overcharge : null,
        effort: 'LOW',
        assumptions: ['POLICY_DECLARATION_RATE_SCHEDULE'],
        next_action: `Cite policy declaration rate schedule for class ${classKey} to correct billed rate.`,
      });
    }

    if (
      validPolicyPeriod &&
      isIsoDate(line.work_start_date) &&
      isIsoDate(line.work_end_date) &&
      (line.work_end_date < policyStart! || line.work_start_date > policyEnd!)
    ) {
      const impact =
        line.billed_premium_cents ??
        (effectiveLineRate > 0
          ? calculateManualPremiumCents(line.billed_exposure_cents, effectiveLineRate)
          : null);
      findings.push({
        id: `carrier:outofperiod:${line.id}`,
        tier: line.review_status === 'CONFIRMED' ? 'VERIFIED' : 'PRELIMINARY_PROXY',
        category: 'OUT_OF_PERIOD_CHARGE',
        severity: 'HIGH',
        vendor_id: line.vendor_id ?? null,
        vendor_name: vendor?.canonical_name ?? line.raw_label,
        title: `Out-of-period charge billed for "${line.raw_label}"`,
        evidence_refs: [ref],
        rule_id: boundaryRuleId,
        calculation_trace: {
          policy_period_start: policyStart,
          policy_period_end: policyEnd,
          work_start_date: line.work_start_date,
          work_end_date: line.work_end_date,
          billed_exposure_cents: line.billed_exposure_cents,
        },
        impact_cents: impact,
        effort: 'LOW',
        assumptions: ['WORK_OUTSIDE_POLICY_DATES'],
        next_action: `Submit dated invoices showing work for "${line.raw_label}" occurred outside ${policyStart}–${policyEnd}.`,
      });
    }
  }

  // 2. Subcontractor Ledger Exposure & Evidence Findings
  const ledgerExposureByClass = new Map<string, { exposureCents: number; rateMicros: number }>();

  for (const vendor of input.vendors) {
    const vendorPayments = input.payments.filter((p) => p.vendor_id === vendor.id);
    if (!vendorPayments.length) continue;

    const confirmedRanges = input.confirmedCoverages
      .filter((c) => c.vendor_id === vendor.id && isIsoDate(c.effective_date) && isIsoDate(c.expiration_date))
      .map((c) => ({ start: c.effective_date, end: c.expiration_date }));

    let missingWorkDateCount = 0;
    let boundaryExposureCents = 0;
    let uncoveredExposureCents = 0;
    let partialGapCount = 0;
    let missingCoiCount = 0;
    const vendorClassCode = vendorPayments.find((p) => p.vendor_class_code)?.vendor_class_code ?? null;
    const { rate: vendorRate, source: rateSource } = resolveRateForClass(vendorClassCode);

    for (const payment of vendorPayments) {
      const hasWorkDates =
        isIsoDate(payment.work_start_date) &&
        isIsoDate(payment.work_end_date) &&
        payment.work_start_date <= payment.work_end_date;
      const payDate = isIsoDate(payment.payment_date) ? payment.payment_date : null;
      const effStart = hasWorkDates ? payment.work_start_date! : payDate;
      const effEnd = hasWorkDates ? payment.work_end_date! : payDate;

      if (!hasWorkDates) missingWorkDateCount++;

      if (validPolicyPeriod && effStart && effEnd) {
        if (effEnd < policyStart! || effStart > policyEnd!) continue;
        if (hasWorkDates && (effStart < policyStart! || effEnd > policyEnd!)) {
          boundaryExposureCents += payment.amount_cents;
          continue;
        }
      }

      const covStatus =
        effStart && effEnd
          ? determineCoverageStatus({ start: effStart, end: effEnd }, confirmedRanges)
          : 'NO_MATCHING_COI';

      if (covStatus !== 'DOCUMENTED_FOR_PERIOD') {
        uncoveredExposureCents += payment.amount_cents;
        if (confirmedRanges.length > 0) partialGapCount++;
        else missingCoiCount++;

        const classKey = (payment.vendor_class_code ?? 'DEFAULT').trim().toUpperCase() || 'DEFAULT';
        const lineRate = resolveRateForClass(payment.vendor_class_code).rate ?? 0;
        const bucket = ledgerExposureByClass.get(classKey) ?? { exposureCents: 0, rateMicros: lineRate };
        bucket.exposureCents += payment.amount_cents;
        ledgerExposureByClass.set(classKey, bucket);
      }
    }

    const vendorTier: 'VERIFIED' | 'PRELIMINARY_PROXY' =
      missingWorkDateCount === 0 && Boolean(input.audit.assumptions_confirmed_at) && primaryRuleRes.supported
        ? 'VERIFIED'
        : 'PRELIMINARY_PROXY';

    if (uncoveredExposureCents > 0) {
      const impact =
        primaryRuleRes.supported && vendorRate !== null
          ? calculateManualPremiumCents(uncoveredExposureCents, vendorRate)
          : null;
      const category: ForensicFindingCategory =
        partialGapCount > 0 && missingCoiCount === 0 ? 'COVERAGE_GAP' : 'MISSING_COI';
      const proofHint =
        jurisdiction === 'NY'
          ? 'NY Form C-105.2, U-26.3, SI-12, or CE-200 exemption (not ACORD 25)'
          : 'Workers Compensation COI';
      findings.push({
        id: `vendor:${category.toLowerCase()}:${vendor.id}`,
        tier: vendorTier,
        category,
        severity: 'HIGH',
        vendor_id: vendor.id,
        vendor_name: vendor.canonical_name,
        title:
          category === 'COVERAGE_GAP'
            ? `Coverage date gap for ${vendor.canonical_name}`
            : `Missing confirmed WC proof for ${vendor.canonical_name}`,
        evidence_refs: vendorPayments.slice(0, 5).map((p) => ({
          document_id: p.source_document_id,
          row_id: p.id,
        })),
        rule_id: primaryRuleId,
        calculation_trace: {
          exposure_cents: uncoveredExposureCents,
          rate_micros_per_100: vendorRate,
          rate_source: rateSource,
          manual_premium_cents: impact,
          modifiers_applied: false,
        },
        impact_cents: impact,
        effort: 'MEDIUM',
        assumptions: [
          'FULL_VENDOR_PAYMENTS',
          ...(missingWorkDateCount > 0 ? ['PAYMENT_DATE_PROXY_UNVERIFIED'] : []),
          ...(input.modifiers.length === 0 ? ['PRE_MODIFIER_MANUAL_ONLY'] : []),
        ],
        next_action:
          category === 'COVERAGE_GAP'
            ? `Request renewal or prior-term ${proofHint} from ${vendor.canonical_name} covering the uncovered work dates.`
            : `Request a ${proofHint} from ${vendor.canonical_name} covering the audit period.`,
      });
    }

    if (boundaryExposureCents > 0) {
      const impact =
        primaryRuleRes.supported && vendorRate !== null
          ? calculateManualPremiumCents(boundaryExposureCents, vendorRate)
          : null;
      findings.push({
        id: `vendor:boundary:${vendor.id}`,
        tier: vendorTier,
        category: 'SPANS_POLICY_BOUNDARY',
        severity: 'MEDIUM',
        vendor_id: vendor.id,
        vendor_name: vendor.canonical_name,
        title: `Work spans policy boundary for ${vendor.canonical_name}`,
        evidence_refs: vendorPayments.slice(0, 3).map((p) => ({
          document_id: p.source_document_id,
          row_id: p.id,
        })),
        rule_id: boundaryRuleId,
        calculation_trace: {
          boundary_exposure_cents: boundaryExposureCents,
          policy_period_start: policyStart,
          policy_period_end: policyEnd,
        },
        impact_cents: impact,
        effort: 'MEDIUM',
        assumptions: ['BOUNDARY_REQUIRES_ALLOCATION'],
        next_action: `Split or document in-period vs. out-of-period work dates for ${vendor.canonical_name} using invoices.`,
      });
    }

    if (missingWorkDateCount > 0) {
      findings.push({
        id: `vendor:workdates:${vendor.id}`,
        tier: 'PRELIMINARY_PROXY',
        category: 'UNCONFIRMED_WORK_DATES',
        severity: 'MEDIUM',
        vendor_id: vendor.id,
        vendor_name: vendor.canonical_name,
        title: `${missingWorkDateCount} payment(s) for ${vendor.canonical_name} need confirmed work dates`,
        evidence_refs: [],
        rule_id: boundaryRuleId,
        calculation_trace: { unconfirmed_payment_count: missingWorkDateCount },
        impact_cents: null,
        effort: 'LOW',
        assumptions: ['PAYMENT_DATE_IS_NOT_WORK_DATE'],
        next_action: `Bulk-confirm actual work dates for ${vendor.canonical_name} before exporting a dispute packet.`,
      });
    }

    const vendorPendingMatches = input.pendingMatches.filter((m) => m.vendor_id === vendor.id);
    if (vendorPendingMatches.length > 0) {
      findings.push({
        id: `vendor:alias:${vendor.id}`,
        tier: 'PRELIMINARY_PROXY',
        category: 'AMBIGUOUS_VENDOR_ALIAS',
        severity: 'MEDIUM',
        vendor_id: vendor.id,
        vendor_name: vendor.canonical_name,
        title: `Review ${vendorPendingMatches.length} candidate COI match(es) for ${vendor.canonical_name}`,
        evidence_refs: vendorPendingMatches.map((m) => ({ row_id: m.coverage_record_id })),
        rule_id: primaryRuleId,
        calculation_trace: { candidate_match_count: vendorPendingMatches.length },
        impact_cents:
          primaryRuleRes.supported && uncoveredExposureCents > 0 && vendorRate !== null
            ? calculateManualPremiumCents(uncoveredExposureCents, vendorRate)
            : null,
        effort: 'LOW',
        assumptions: ['HUMAN_CONFIRMATION_REQUIRED'],
        next_action: `Confirm whether the candidate COI matches ${vendor.canonical_name} to clear its exposure.`,
      });
    }
  }

  const reconstructedCarrierWaterfall = calculateMultiRateWaterfall(carrierClassLines, input.modifiers);
  const ledgerLines: ClassExposureLine[] = [...ledgerExposureByClass.entries()].map(
    ([classCode, bucket]) => ({
      classCode,
      exposureCents: bucket.exposureCents,
      rateMicrosPer100: bucket.rateMicros,
    })
  );
  const reconstructedLedgerWaterfall = calculateMultiRateWaterfall(ledgerLines, input.modifiers);

  const carrierBilledExposureCents = Number(carrierBilledExposure);
  const carrierBilledPremiumCents = Number(carrierBilledPremium);
  const unexplainedCarrierMathDeltaCents =
    input.carrierLines.length > 0
      ? carrierBilledPremiumCents - reconstructedCarrierWaterfall.manualPremiumCents
      : 0;
  const billVsLedgerExposureDeltaCents =
    input.carrierLines.length > 0
      ? carrierBilledExposureCents - reconstructedLedgerWaterfall.totalExposureCents
      : 0;

  const { rankedRecoveryActions, unknownImpactActions } = rankRecoveryActions(findings);

  return {
    jurisdiction,
    jurisdictionProfile,
    ruleStatus: {
      primaryRuleId: primaryRuleRes.supported ? primaryRuleRes.rule.id : null,
      supported: primaryRuleRes.supported,
      limitationsNotice: primaryRuleRes.supported
        ? primaryRuleRes.rule.limitations_notice
        : primaryRuleRes.reason,
      caveats: jurisdictionProfile?.caveats ?? [],
    },
    reconstruction: {
      carrierBilledExposureCents,
      carrierBilledPremiumCents,
      reconstructedCarrierWaterfall,
      reconstructedLedgerWaterfall,
      unexplainedCarrierMathDeltaCents,
      billVsLedgerExposureDeltaCents,
    },
    findings,
    rankedRecoveryActions,
    unknownImpactActions,
  };
}

export interface RecoveryScenarioInput {
  assumedCoveredVendorIds?: string[] | undefined;
  removedCarrierLineIds?: string[] | undefined;
  overrideRatesByClass?: Record<string, number> | undefined;
  conditionalLaborPercentByVendor?: Record<string, number> | undefined;
}

export interface RecoveryScenarioResult {
  hypothetical: true;
  baselineLedgerPremiumCents: number;
  scenarioLedgerPremiumCents: number;
  ledgerPremiumDeltaCents: number;
  baselineCarrierPremiumCents: number;
  scenarioCarrierPremiumCents: number;
  carrierPremiumDeltaCents: number;
  nonOverlapGuarantee: true;
  assumptions: string[];
}

export function evaluateRecoveryScenario(
  baseInput: ForensicAuditInput,
  scenario: RecoveryScenarioInput
): RecoveryScenarioResult {
  const baseline = buildForensicReport(baseInput);

  const coveredSet = new Set(scenario.assumedCoveredVendorIds ?? []);
  const removedLines = new Set(scenario.removedCarrierLineIds ?? []);
  const rateOverrides = scenario.overrideRatesByClass ?? {};
  const laborOverrides = scenario.conditionalLaborPercentByVendor ?? {};

  const scenarioRates = baseInput.classRates.map((cr) => {
    const key = cr.class_code.trim().toUpperCase();
    return key in rateOverrides ? { ...cr, rate_micros_per_100: rateOverrides[key]! } : cr;
  });
  for (const [code, rate] of Object.entries(rateOverrides)) {
    const key = code.trim().toUpperCase();
    if (!scenarioRates.some((r) => r.class_code.trim().toUpperCase() === key)) {
      scenarioRates.push({
        class_code: key,
        description: 'Scenario override',
        rate_micros_per_100: rate,
        confirmed_by_user: 0,
      });
    }
  }

  const scenarioPayments = baseInput.payments
    .filter((p) => !coveredSet.has(p.vendor_id))
    .map((p) => {
      const laborPct = laborOverrides[p.vendor_id];
      if (laborPct !== undefined && Number.isFinite(laborPct) && laborPct >= 0 && laborPct <= 100) {
        const scaled = Math.round((p.amount_cents * laborPct) / 100);
        return { ...p, amount_cents: scaled };
      }
      return p;
    });

  const scenarioCarrierLines = baseInput.carrierLines
    .filter((line) => {
      if (removedLines.has(line.id)) return false;
      if (line.vendor_id && coveredSet.has(line.vendor_id)) return false;
      return true;
    })
    .map((line) => {
      const key = (line.class_code ?? '').trim().toUpperCase();
      if (key && key in rateOverrides) {
        const newRate = rateOverrides[key]!;
        return {
          ...line,
          billed_rate_micros_per_100: newRate,
          billed_premium_cents: calculateManualPremiumCents(line.billed_exposure_cents, newRate),
        };
      }
      return line;
    });

  const simulated = buildForensicReport({
    ...baseInput,
    payments: scenarioPayments,
    classRates: scenarioRates,
    carrierLines: scenarioCarrierLines,
  });

  const baselineLedgerPremiumCents = baseline.reconstruction.reconstructedLedgerWaterfall.finalPremiumCents;
  const scenarioLedgerPremiumCents = simulated.reconstruction.reconstructedLedgerWaterfall.finalPremiumCents;
  const baselineCarrierPremiumCents = baseline.reconstruction.reconstructedCarrierWaterfall.finalPremiumCents;
  const scenarioCarrierPremiumCents = simulated.reconstruction.reconstructedCarrierWaterfall.finalPremiumCents;

  const assumptions = ['HYPOTHETICAL_SCENARIO_ONLY', 'RECOMPUTED_FROM_UNDERLYING_LEDGER_NO_DOUBLE_COUNT'];
  if (Object.keys(laborOverrides).length > 0) {
    assumptions.push('CONDITIONAL_LABOR_SPLIT_DRAFT_RULE_REQUIRES_ITEMIZED_INVOICES');
  }

  return {
    hypothetical: true,
    baselineLedgerPremiumCents,
    scenarioLedgerPremiumCents,
    ledgerPremiumDeltaCents: baselineLedgerPremiumCents - scenarioLedgerPremiumCents,
    baselineCarrierPremiumCents,
    scenarioCarrierPremiumCents,
    carrierPremiumDeltaCents: baselineCarrierPremiumCents - scenarioCarrierPremiumCents,
    nonOverlapGuarantee: true,
    assumptions,
  };
}
