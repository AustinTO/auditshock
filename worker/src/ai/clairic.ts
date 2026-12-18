import type { Bindings } from '../types/env';
import {
  MODEL_CLAIRIC,
  MODEL_CLAIRIC_FLASH,
  runWorkersAi,
  type WorkersAiUsage,
} from './workers-ai';

export const CLAIRIC_SCHEMA_VERSION = '2.0';
export const MIN_CLAIRIC_FIELD_CONFIDENCE = 0.65;
export const MAX_CLAIRIC_P_NULL = 0.5;

export type ClairicMediaInput =
  | { kind: 'pdf'; base64: string }
  | { kind: 'image'; contentType: string; base64: string };

/**
 * Single-pass PDF page triage schema on @cf/cloudflare/clairic-flash.
 * Strictly non-text fields (enum + boolean) so Clairic executes in 1 pass.
 */
export const CLAIRIC_PDF_TRIAGE_FIELDS = {
  document_type: {
    type: 'enum',
    enum: ['coi', 'wc_policy', 'audit_worksheet', 'invoice', 'endorsement', 'other'],
    instructions: 'Primary insurance or accounting purpose of this page.',
  },
  readable_enough: {
    type: 'boolean',
    instructions: 'Is the text on this page legible enough to extract insurance fields accurately?',
  },
  is_placeholder: {
    type: 'boolean',
    instructions: 'Does this page use placeholder identities such as SAMPLE, ABC Insurance, or CBO NAME instead of a real business?',
  },
  wc_section_present: {
    type: 'boolean',
    instructions: 'Does this page contain a Workers Compensation and Employers Liability section?',
  },
} as const;

/**
 * COI extraction schema on @cf/cloudflare/clairic (27B).
 * Minimizes `text` fields to the 4 identity strings to bound Clairic `usage.passes`;
 * dates and booleans share a single pass.
 */
export const CLAIRIC_COI_FIELDS = {
  named_insured: {
    type: 'text',
    instructions: 'Exact legal name of the Insured in the INSURED box (upper left), NOT the Certificate Holder (bottom left).',
  },
  certificate_holder: {
    type: 'text',
    instructions: 'Exact name of the Certificate Holder in the CERTIFICATE HOLDER box (bottom left), NOT the Insured.',
  },
  certificate_issue_date: {
    type: 'date',
    instructions: 'Certificate issue DATE in the top-right box of the ACORD certificate.',
  },
  wc_section_present: {
    type: 'boolean',
    instructions: 'Whether a WORKERS COMPENSATION AND EMPLOYERS LIABILITY row is present on this certificate.',
  },
  wc_indicated: {
    type: 'boolean',
    instructions: 'Whether Workers Compensation coverage is indicated with a policy number and policy dates on the Workers Compensation row.',
  },
  wc_policy_number: {
    type: 'text',
    instructions: 'Policy number listed specifically on the WORKERS COMPENSATION AND EMPLOYERS LIABILITY row.',
  },
  wc_effective_date: {
    type: 'date',
    instructions: 'POLICY EFF date specifically on the WORKERS COMPENSATION AND EMPLOYERS LIABILITY row.',
  },
  wc_expiration_date: {
    type: 'date',
    instructions: 'POLICY EXP date specifically on the WORKERS COMPENSATION AND EMPLOYERS LIABILITY row.',
  },
  wc_insurer_name: {
    type: 'text',
    instructions: 'Full insurer name from the INSURER(S) AFFORDING COVERAGE box matching the INSR LTR letter on the WORKERS COMPENSATION AND EMPLOYERS LIABILITY row.',
  },
} as const;

export const CLAIRIC_POLICY_FIELDS = {
  insured_name: {
    type: 'text',
    instructions: 'Named insured business on the Workers Compensation policy declarations or audit notice.',
  },
  carrier: {
    type: 'text',
    instructions: 'Issuing insurance carrier name on the policy declarations or audit notice.',
  },
  policy_number: {
    type: 'text',
    instructions: 'Workers Compensation policy number.',
  },
  policy_start: {
    type: 'date',
    instructions: 'Policy period effective/start date.',
  },
  policy_end: {
    type: 'date',
    instructions: 'Policy period expiration/end date.',
  },
  audit_due_date: {
    type: 'date',
    instructions: 'Due date to respond to the premium audit request, if stated.',
  },
} as const;

export interface ResolvedClairicField<T> {
  value: T | null;
  pNull: number | null;
  confidence: number | null;
  needsReview: boolean;
}

export function resolveClairicField<T>(
  answer: any,
  expectedType: 'string' | 'boolean'
): ResolvedClairicField<T> {
  if (!answer || typeof answer !== 'object') {
    return { value: null, pNull: 1, confidence: 0, needsReview: true };
  }
  const pNull =
    typeof answer.p_null === 'number' && Number.isFinite(answer.p_null) ? answer.p_null : null;
  const confidence =
    typeof answer.confidence === 'number' && Number.isFinite(answer.confidence)
      ? answer.confidence
      : null;

  const rawValue = answer.value;
  if (rawValue === null || rawValue === undefined) {
    return { value: null, pNull, confidence, needsReview: false };
  }
  if (expectedType === 'string' && (typeof rawValue !== 'string' || !rawValue.trim())) {
    return { value: null, pNull, confidence, needsReview: true };
  }
  if (expectedType === 'boolean' && typeof rawValue !== 'boolean') {
    return { value: null, pNull, confidence, needsReview: true };
  }

  const lowConfidence =
    (pNull !== null && pNull >= MAX_CLAIRIC_P_NULL) ||
    (confidence !== null && confidence < MIN_CLAIRIC_FIELD_CONFIDENCE);

  if (lowConfidence) {
    // Field-level degradation: clear only the ambiguous field rather than discarding the entire page.
    return { value: null, pNull, confidence, needsReview: true };
  }

  return {
    value: (expectedType === 'string' ? (rawValue as string).trim() : rawValue) as T,
    pNull,
    confidence,
    needsReview: false,
  };
}

function mediaPayload(media: ClairicMediaInput): Record<string, unknown> {
  if (media.kind === 'pdf') {
    return { documents: [{ content_type: 'application/pdf', base64: media.base64 }] };
  }
  return { images: [{ content_type: media.contentType, base64: media.base64 }] };
}

export interface PdfPageTriageResult {
  documentType: string;
  readableEnough: boolean;
  readableProb: number | null;
  isPlaceholder: boolean;
  placeholderProb: number | null;
  wcSectionPresent: boolean;
  truncated: boolean;
  usage: WorkersAiUsage;
}

export async function triagePdfPage(
  env: Bindings,
  auditId: string,
  documentId: string,
  pageNumber: number,
  pdfBase64: string
): Promise<PdfPageTriageResult> {
  const { response, usage } = await runWorkersAi<any>(env, {
    auditId,
    documentId,
    pageNumber,
    stage: 'pdf_page_triage',
    modelId: MODEL_CLAIRIC_FLASH,
    payload: {
      model: 'clairic-flash',
      documents: [{ content_type: 'application/pdf', base64: pdfBase64 }],
      fields: CLAIRIC_PDF_TRIAGE_FIELDS,
    },
  });

  const answers = response?.answers ?? {};
  const docTypeField = resolveClairicField<string>(answers.document_type, 'string');
  const readableField = resolveClairicField<boolean>(answers.readable_enough, 'boolean');
  const placeholderField = resolveClairicField<boolean>(answers.is_placeholder, 'boolean');
  const wcSectionField = resolveClairicField<boolean>(answers.wc_section_present, 'boolean');

  const allowedTypes = new Set(['coi', 'wc_policy', 'audit_worksheet', 'invoice', 'endorsement', 'other']);
  const documentType =
    docTypeField.value && allowedTypes.has(docTypeField.value) ? docTypeField.value : 'other';

  return {
    documentType,
    readableEnough: readableField.value === true,
    readableProb: readableField.confidence,
    isPlaceholder: placeholderField.value === true,
    placeholderProb:
      placeholderField.value === true
        ? placeholderField.confidence
        : placeholderField.confidence !== null
          ? Number((1 - placeholderField.confidence).toFixed(4))
          : null,
    wcSectionPresent: wcSectionField.value === true,
    truncated: Boolean(response?.truncated),
    usage,
  };
}

export interface CoiClairicExtractionResult {
  namedInsured: string | null;
  certificateHolder: string | null;
  certificateIssueDate: string | null;
  wcSectionPresent: boolean;
  wcIndicated: boolean;
  wcPolicyNumber: string | null;
  wcEffectiveDate: string | null;
  wcExpirationDate: string | null;
  wcInsurerName: string | null;
  needsReviewFields: string[];
  fieldConfidence: Record<string, { pNull: number | null; confidence: number | null; needsReview: boolean }>;
  truncated: boolean;
  modelId: string;
  schemaVersion: string;
  usage: WorkersAiUsage;
  rawAnswers: Record<string, unknown>;
}

export async function extractCoiWithClairic(
  env: Bindings,
  auditId: string,
  documentId: string,
  pageNumber: number,
  media: ClairicMediaInput
): Promise<CoiClairicExtractionResult> {
  const { response, usage } = await runWorkersAi<any>(env, {
    auditId,
    documentId,
    pageNumber,
    stage: 'coi_extraction',
    modelId: MODEL_CLAIRIC,
    payload: {
      model: 'clairic',
      ...mediaPayload(media),
      fields: CLAIRIC_COI_FIELDS,
    },
  });

  const answers = response?.answers ?? {};
  const namedInsured = resolveClairicField<string>(answers.named_insured, 'string');
  const certificateHolder = resolveClairicField<string>(answers.certificate_holder, 'string');
  const certificateIssueDate = resolveClairicField<string>(answers.certificate_issue_date, 'string');
  const wcSectionPresent = resolveClairicField<boolean>(answers.wc_section_present, 'boolean');
  const wcIndicated = resolveClairicField<boolean>(answers.wc_indicated, 'boolean');
  const wcPolicyNumber = resolveClairicField<string>(answers.wc_policy_number, 'string');
  const wcEffectiveDate = resolveClairicField<string>(answers.wc_effective_date, 'string');
  const wcExpirationDate = resolveClairicField<string>(answers.wc_expiration_date, 'string');
  const wcInsurerName = resolveClairicField<string>(answers.wc_insurer_name, 'string');

  const resolvedMap = {
    named_insured: namedInsured,
    certificate_holder: certificateHolder,
    certificate_issue_date: certificateIssueDate,
    wc_section_present: wcSectionPresent,
    wc_indicated: wcIndicated,
    wc_policy_number: wcPolicyNumber,
    wc_effective_date: wcEffectiveDate,
    wc_expiration_date: wcExpirationDate,
    wc_insurer_name: wcInsurerName,
  };

  const fieldConfidence: Record<
    string,
    { pNull: number | null; confidence: number | null; needsReview: boolean }
  > = {};
  const needsReviewFields: string[] = [];

  for (const [key, item] of Object.entries(resolvedMap)) {
    fieldConfidence[key] = {
      pNull: item.pNull,
      confidence: item.confidence,
      needsReview: item.needsReview,
    };
    if (item.needsReview) needsReviewFields.push(key);
  }

  return {
    namedInsured: namedInsured.value,
    certificateHolder: certificateHolder.value,
    certificateIssueDate: certificateIssueDate.value,
    wcSectionPresent: wcSectionPresent.value === true,
    wcIndicated: wcIndicated.value === true,
    wcPolicyNumber: wcPolicyNumber.value,
    wcEffectiveDate: wcEffectiveDate.value,
    wcExpirationDate: wcExpirationDate.value,
    wcInsurerName: wcInsurerName.value,
    needsReviewFields,
    fieldConfidence,
    truncated: Boolean(response?.truncated),
    modelId: MODEL_CLAIRIC,
    schemaVersion: CLAIRIC_SCHEMA_VERSION,
    usage,
    rawAnswers: answers,
  };
}

export async function extractPolicyWithClairic(
  env: Bindings,
  auditId: string,
  documentId: string,
  pageNumber: number,
  media: ClairicMediaInput
) {
  const { response, usage } = await runWorkersAi<any>(env, {
    auditId,
    documentId,
    pageNumber,
    stage: 'policy_extraction',
    modelId: MODEL_CLAIRIC,
    payload: {
      model: 'clairic',
      ...mediaPayload(media),
      fields: CLAIRIC_POLICY_FIELDS,
    },
  });

  const answers = response?.answers ?? {};
  const fields = {
    insured_name: resolveClairicField<string>(answers.insured_name, 'string'),
    carrier: resolveClairicField<string>(answers.carrier, 'string'),
    policy_number: resolveClairicField<string>(answers.policy_number, 'string'),
    policy_start: resolveClairicField<string>(answers.policy_start, 'string'),
    policy_end: resolveClairicField<string>(answers.policy_end, 'string'),
    audit_due_date: resolveClairicField<string>(answers.audit_due_date, 'string'),
  };

  return {
    fields,
    truncated: Boolean(response?.truncated),
    modelId: MODEL_CLAIRIC,
    schemaVersion: CLAIRIC_SCHEMA_VERSION,
    usage,
    rawAnswers: answers,
  };
}
