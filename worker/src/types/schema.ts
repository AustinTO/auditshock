import { z } from 'zod';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const time = Date.parse(value);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
  }, 'Invalid calendar date');

const periods = {
  name: z.string().trim().min(1).max(200).optional(),
  policy_period_start: isoDate.optional(),
  policy_period_end: isoDate.optional(),
  jurisdiction: z.string().trim().min(2).max(16).optional(),
  workflow_mode: z.enum(['PREP', 'BILL_RESCUE']).optional(),
};

export const createAuditSchema = z
  .object(periods)
  .refine(
    (v) => !v.policy_period_start || !v.policy_period_end || v.policy_period_start <= v.policy_period_end,
    'Policy dates are reversed'
  );

export const updateAuditSchema = z
  .object({
    ...periods,
    exposure_basis: z.literal('FULL_VENDOR_PAYMENTS').optional(),
    wc_rate_micros_per_100: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    assumptions_confirmed: z.boolean().optional(),
  })
  .refine(
    (v) => !v.policy_period_start || !v.policy_period_end || v.policy_period_start <= v.policy_period_end,
    'Policy dates are reversed'
  );

export const ledgerMappingSchema = z.object({
  headerRowIndex: z.number().int().nonnegative().max(100).optional(),
  vendor: z.string().trim().min(1).max(128).optional(),
  amount: z.string().trim().min(1).max(128).optional(),
  date: z.string().trim().min(1).max(128).optional(),
  memo: z.string().trim().min(1).max(128).optional(),
  workStart: z.string().trim().min(1).max(128).optional(),
  workEnd: z.string().trim().min(1).max(128).optional(),
  classCode: z.string().trim().min(1).max(128).optional(),
});

export const importCommitSchema = z.object({
  document_id: z.string().trim().min(1).max(128),
  sheet_name: z.string().trim().min(1).max(128).optional(),
  mapping: ledgerMappingSchema.optional(),
});

export const mergeVendorsSchema = z.object({
  target_vendor_id: z.string().trim().min(1).max(128),
  source_vendor_ids: z.array(z.string().trim().min(1).max(128)).min(1).max(50),
});

export const splitVendorAliasSchema = z.object({
  alias_id: z.string().trim().min(1).max(128),
  canonical_name: z.string().trim().min(1).max(200).optional(),
});

export const bulkWorkDatesSchema = z
  .object({
    payment_ids: z.array(z.string().trim().min(1).max(128)).min(1).max(1000).optional(),
    vendor_id: z.string().trim().min(1).max(128).optional(),
    work_start_date: isoDate.optional(),
    work_end_date: isoDate.optional(),
    use_payment_date_as_work_date: z.boolean().optional(),
  })
  .refine((v) => Boolean(v.payment_ids?.length || v.vendor_id), 'Select payment_ids or vendor_id')
  .refine(
    (v) =>
      v.use_payment_date_as_work_date === true ||
      Boolean(v.work_start_date && v.work_end_date && v.work_start_date <= v.work_end_date),
    'Provide valid work_start_date and work_end_date or set use_payment_date_as_work_date'
  );

export const putRatesSchema = z.object({
  class_rates: z
    .array(
      z.object({
        class_code: z.string().trim().min(1).max(32),
        description: z.string().trim().max(200).nullable().optional(),
        rate_micros_per_100: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
        confirmed_by_user: z.boolean().optional().default(true),
      })
    )
    .max(100),
  modifiers: z
    .array(
      z.object({
        modifier_type: z.enum([
          'EMR',
          'SCHEDULE_CREDIT',
          'PREMIUM_DISCOUNT',
          'EXPENSE_CONSTANT',
          'TERRORISM',
          'OTHER',
        ]),
        label: z.string().trim().max(120).nullable().optional(),
        factor_micros: z.number().int().nonnegative().max(10_000_000).nullable().optional(),
        flat_cents: z.number().int().min(-100_000_000).max(100_000_000).nullable().optional(),
        apply_order: z.number().int().nonnegative().max(100),
        confirmed_by_user: z.boolean().optional().default(true),
      })
    )
    .max(30)
    .optional()
    .default([]),
});

export const putWorksheetLinesSchema = z.object({
  lines: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(128).optional(),
        source_document_id: z.string().trim().min(1).max(128).nullable().optional(),
        source_page_number: z.number().int().positive().nullable().optional(),
        vendor_id: z.string().trim().min(1).max(128).nullable().optional(),
        raw_label: z.string().trim().min(1).max(300),
        class_code: z.string().trim().max(32).nullable().optional(),
        work_start_date: isoDate.nullable().optional(),
        work_end_date: isoDate.nullable().optional(),
        billed_exposure_cents: z.number().int().min(-100_000_000_000).max(100_000_000_000),
        billed_rate_micros_per_100: z.number().int().nonnegative().nullable().optional(),
        billed_premium_cents: z.number().int().nullable().optional(),
        review_status: z.enum(['NEEDS_REVIEW', 'CONFIRMED', 'REJECTED']).optional().default('CONFIRMED'),
      })
    )
    .max(300),
});

export const scenarioEvaluateSchema = z.object({
  assumed_covered_vendor_ids: z.array(z.string().trim().min(1).max(128)).max(200).optional(),
  removed_carrier_line_ids: z.array(z.string().trim().min(1).max(128)).max(300).optional(),
  override_rates_by_class: z.record(z.string().trim().min(1).max(32), z.number().int().nonnegative()).optional(),
  conditional_labor_percent_by_vendor: z
    .record(z.string().trim().min(1).max(128), z.number().min(0).max(100))
    .optional(),
});

export const checkoutSchema = z.object({
  success_url: z.string().url().max(500).optional(),
  cancel_url: z.string().url().max(500).optional(),
});
