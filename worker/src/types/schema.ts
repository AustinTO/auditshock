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
