export interface PaymentRecord {
  amountCents: number;
  coverageStatus: string;
  userExcluded?: boolean;
}

export interface ExposureAssumptions {
  basis: 'FULL_VENDOR_PAYMENTS' | 'USER_ENTERED_LABOR_PORTION' | 'CUSTOM_EXPOSURE';
  wcRateMicrosPer100: number; // e.g. 5.00 rate -> 5000000 micros
}

export function roundBigIntRatio(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error('Denominator must be positive');
  const half = denominator / 2n;
  const shifted = numerator + half;
  return shifted >= 0n ? shifted / denominator : -((-shifted + denominator - 1n) / denominator);
}

export function calculateManualPremiumCents(
  exposureCents: number,
  wcRateMicrosPer100: number
): number {
  if (!Number.isSafeInteger(exposureCents)) {
    throw new Error('Exposure cents must be a safe integer');
  }
  if (!Number.isSafeInteger(wcRateMicrosPer100) || wcRateMicrosPer100 < 0) {
    throw new Error('Rate must be a nonnegative safe integer');
  }
  const product = BigInt(exposureCents) * BigInt(wcRateMicrosPer100);
  const premium = Number(roundBigIntRatio(product, 100_000_000n));
  if (!Number.isSafeInteger(premium)) {
    throw new Error('Premium exceeds safe integer range');
  }
  return premium;
}

export function calculatePotentialExposure(
  payments: PaymentRecord[],
  assumptions: ExposureAssumptions
): { totalExposureCents: number; estimatedPremiumImpactCents: number } {
  if (assumptions.basis !== 'FULL_VENDOR_PAYMENTS') {
    throw new Error('Only FULL_VENDOR_PAYMENTS exposure basis is supported');
  }
  if (!Number.isSafeInteger(assumptions.wcRateMicrosPer100) || assumptions.wcRateMicrosPer100 < 0) {
    throw new Error('Rate must be a nonnegative safe integer');
  }
  let exposure = 0n;
  for (const payment of payments) {
    if (!Number.isSafeInteger(payment.amountCents)) throw new Error('Payment cents must be a safe integer');
    if (!payment.userExcluded && payment.coverageStatus !== 'DOCUMENTED_FOR_PERIOD') {
      exposure += BigInt(payment.amountCents);
    }
  }
  const totalExposureCents = Number(exposure);
  if (!Number.isSafeInteger(totalExposureCents)) {
    throw new Error('Exposure exceeds safe integer range');
  }
  const estimatedPremiumImpactCents = calculateManualPremiumCents(
    totalExposureCents,
    assumptions.wcRateMicrosPer100
  );
  return { totalExposureCents, estimatedPremiumImpactCents };
}

export type PolicyModifierType =
  | 'EMR'
  | 'SCHEDULE_CREDIT'
  | 'PREMIUM_DISCOUNT'
  | 'EXPENSE_CONSTANT'
  | 'TERRORISM'
  | 'OTHER';

export interface PolicyModifierInput {
  id?: string | undefined;
  modifierType: PolicyModifierType;
  label?: string | null | undefined;
  /** Factor in micro-units where 1_000_000 = 1.000000 (e.g. EMR 1.12 -> 1_120_000; 10% credit -> 900_000). */
  factorMicros?: number | null | undefined;
  /** Flat fee/credit in integer cents (e.g. Expense Constant $200 -> 20_000). */
  flatCents?: number | null | undefined;
  applyOrder: number;
}

export interface ClassExposureLine {
  classCode: string;
  exposureCents: number;
  rateMicrosPer100: number;
}

export interface CalculationTraceStep {
  step: string;
  label: string;
  inputCents: number;
  factorMicros: number | null;
  flatCents: number | null;
  outputCents: number;
  deltaCents: number;
}

export interface MultiRateWaterfallResult {
  totalExposureCents: number;
  manualPremiumCents: number;
  finalPremiumCents: number;
  modifiersApplied: boolean;
  modifierStatus: 'APPLIED' | 'PRE_MODIFIER_MANUAL_ONLY';
  lines: Array<{
    classCode: string;
    exposureCents: number;
    rateMicrosPer100: number;
    manualPremiumCents: number;
  }>;
  trace: CalculationTraceStep[];
}

/**
 * Deterministic multi-class manual premium + ordered policy modifier waterfall.
 * Uses exact BigInt integer cents and micro-unit factors (1_000_000 = 1.0) with half-up rounding.
 */
export function calculateMultiRateWaterfall(
  lines: ClassExposureLine[],
  modifiers: PolicyModifierInput[] = []
): MultiRateWaterfallResult {
  let totalExposure = 0n;
  let manualPremium = 0n;

  const computedLines = lines.map((line) => {
    const linePremium = calculateManualPremiumCents(line.exposureCents, line.rateMicrosPer100);
    totalExposure += BigInt(line.exposureCents);
    manualPremium += BigInt(linePremium);
    return {
      classCode: line.classCode,
      exposureCents: line.exposureCents,
      rateMicrosPer100: line.rateMicrosPer100,
      manualPremiumCents: linePremium,
    };
  });

  const totalExposureCents = Number(totalExposure);
  const manualPremiumCents = Number(manualPremium);
  if (!Number.isSafeInteger(totalExposureCents) || !Number.isSafeInteger(manualPremiumCents)) {
    throw new Error('Multi-rate totals exceed safe integer range');
  }

  const trace: CalculationTraceStep[] = [
    {
      step: 'MANUAL_PREMIUM',
      label: `Manual premium across ${computedLines.length} class line(s)`,
      inputCents: totalExposureCents,
      factorMicros: null,
      flatCents: null,
      outputCents: manualPremiumCents,
      deltaCents: manualPremiumCents,
    },
  ];

  if (!modifiers.length) {
    return {
      totalExposureCents,
      manualPremiumCents,
      finalPremiumCents: manualPremiumCents,
      modifiersApplied: false,
      modifierStatus: 'PRE_MODIFIER_MANUAL_ONLY',
      lines: computedLines,
      trace,
    };
  }

  const sorted = [...modifiers].sort((a, b) => a.applyOrder - b.applyOrder);
  let running = BigInt(manualPremiumCents);

  for (const mod of sorted) {
    const before = Number(running);
    let afterBig = running;

    if (mod.factorMicros !== null && mod.factorMicros !== undefined) {
      if (!Number.isSafeInteger(mod.factorMicros) || mod.factorMicros < 0) {
        throw new Error(`Invalid modifier factorMicros for ${mod.modifierType}`);
      }
      afterBig = roundBigIntRatio(running * BigInt(mod.factorMicros), 1_000_000n);
    }

    if (mod.flatCents !== null && mod.flatCents !== undefined) {
      if (!Number.isSafeInteger(mod.flatCents)) {
        throw new Error(`Invalid modifier flatCents for ${mod.modifierType}`);
      }
      afterBig += BigInt(mod.flatCents);
    }

    const after = Number(afterBig);
    if (!Number.isSafeInteger(after)) {
      throw new Error('Modified premium exceeds safe integer range');
    }

    trace.push({
      step: mod.modifierType,
      label: mod.label || mod.modifierType.replaceAll('_', ' '),
      inputCents: before,
      factorMicros: mod.factorMicros ?? null,
      flatCents: mod.flatCents ?? null,
      outputCents: after,
      deltaCents: after - before,
    });

    running = afterBig;
  }

  return {
    totalExposureCents,
    manualPremiumCents,
    finalPremiumCents: Number(running),
    modifiersApplied: true,
    modifierStatus: 'APPLIED',
    lines: computedLines,
    trace,
  };
}
