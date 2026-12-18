import { Bindings } from '../types/env';
import { v4 as uuidv4 } from 'uuid';
import { MODEL_CLEF_2, MODEL_CLEF_FLASH, runWorkersAi } from './workers-ai';

export const CLEF_PACKS = {
  DOCUMENT_CLASSIFICATION: {
    version: '1.0',
    model: MODEL_CLEF_FLASH,
    questions: {
      document_type: {
        type: 'choice',
        instructions: 'Classify this uploaded document by its primary business purpose. Do not infer beyond the document contents.',
        criteria: {
          coi: 'Certificate of insurance or evidence of insurance, including ACORD-style certificates.',
          wc_policy: 'Workers compensation insurance policy, declaration page, endorsement, or policy schedule.',
          audit_notice: 'Premium audit request, audit instructions, audit questionnaire, or audit notice.',
          vendor_ledger: 'Vendor, subcontractor, accounts-payable, or payment ledger containing multiple transaction records.',
          payroll_report: 'Payroll report or employee wage report.',
          invoice: 'A single vendor invoice, bill, or statement.',
          other: 'None of the listed categories fit reliably.'
        }
      },
      readable_enough: {
        type: 'noul',
        instructions: 'Is there enough legible information in this representation to perform reliable structured extraction?'
      },
      needs_manual_review: {
        type: 'noul',
        instructions: 'Is the document type or readable content sufficiently ambiguous that a human should review it before relying on extracted facts?'
      }
    }
  },
  IMAGE_TRIAGE: {
    version: '2.0',
    model: MODEL_CLEF_FLASH,
    questions: {
      document_type: {
        type: 'choice',
        instructions: 'Classify this photographed or scanned business document by its primary purpose.',
        criteria: {
          coi: 'Certificate of insurance or ACORD 25 certificate.',
          wc_policy: 'Workers compensation insurance policy, declarations page, or endorsement.',
          audit_worksheet: 'Carrier premium audit bill, audit summary, or audit worksheet.',
          invoice: 'Single vendor invoice, bill, or statement.',
          other: 'None of the listed categories fit reliably.'
        }
      },
      readable_enough: {
        type: 'noul',
        instructions: 'Is this image sharp and legible enough to extract insurance identity and dates reliably?'
      },
      is_placeholder: {
        type: 'noul',
        instructions: 'Does this image appear to be a blank/sample placeholder form rather than a real business document?'
      },
      needs_manual_review: {
        type: 'noul',
        instructions: 'Is the layout, glare, cropping, or handwriting ambiguous enough that human review is required?'
      }
    }
  },
  VENDOR_MATCH: {
    version: '1.0',
    model: MODEL_CLEF_FLASH,
    questions: {
      same_business: {
        type: 'noul',
        instructions: 'Based only on the supplied business identity evidence, are these likely the same legal/business entity or an obvious spelling/format variation of the same entity? Do not treat certificate-holder identity as proof that the named insured is the vendor.'
      },
      match_strength: {
        type: 'score',
        instructions: 'Rate the strength of the evidence that these records represent the same business.',
        criteria: [
          'No credible evidence',
          'Weak evidence',
          'Plausible but ambiguous',
          'Strong evidence',
          'Near-certain identity match'
        ]
      },
      primary_reason: {
        type: 'choice',
        instructions: 'What best describes the identity evidence?',
        criteria: {
          exact_or_format: 'Names differ only by punctuation, spacing, corporate suffix, or obvious formatting.',
          dba_or_alias: 'Evidence indicates a DBA, trade-name, or alias relationship.',
          address_support: 'Address or other independent business information strongly supports the match.',
          name_only: 'The possible match rests mainly on similar names.',
          conflicting: 'The records contain conflicting identity information.',
          insufficient: 'There is not enough information to decide.'
        }
      }
    }
  },
  VENDOR_MATCH_DEEP: {
    version: '2.0',
    model: MODEL_CLEF_2,
    questions: {
      same_business: {
        type: 'noul',
        instructions: 'Based only on the supplied business identity evidence, are these likely the same legal/business entity or a DBA/alias variation? Never treat certificate-holder identity as proof that the named insured is the vendor.'
      },
      match_strength: {
        type: 'score',
        instructions: 'Rate the strength of the evidence that these records represent the same business.',
        criteria: [
          'No credible evidence',
          'Weak evidence',
          'Plausible but ambiguous',
          'Strong evidence',
          'Near-certain identity match'
        ]
      },
      primary_reason: {
        type: 'choice',
        instructions: 'What best describes the identity evidence?',
        criteria: {
          exact_or_format: 'Names differ only by punctuation, spacing, corporate suffix, or obvious formatting.',
          dba_or_alias: 'Evidence indicates a DBA, trade-name, or alias relationship.',
          address_support: 'Address or other independent business information strongly supports the match.',
          name_only: 'The possible match rests mainly on similar names.',
          conflicting: 'The records contain conflicting identity information.',
          insufficient: 'There is not enough information to decide.'
        }
      }
    }
  }
};

function clefModelSelector(modelId: string): string {
  if (modelId.endsWith('clef-flash')) return 'clef-flash';
  if (modelId.endsWith('clef-2')) return 'clef-2';
  return 'clef';
}

function validateClefAnswers(
  questions: Record<string, { type: string }>,
  rawAnswers: unknown
): Record<string, unknown> {
  if (!rawAnswers || typeof rawAnswers !== 'object') throw new Error('Clef returned no answers');
  const answers: Record<string, unknown> = {};
  const probability = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
  for (const [key, question] of Object.entries(questions)) {
    const answer = (rawAnswers as Record<string, any>)[key];
    if (question.type === 'noul') {
      const yes = typeof answer === 'number' ? answer : answer?.noul ?? answer?.p_yes;
      if (!probability(yes)) throw new Error(`Invalid Clef probability: ${key}`);
      answers[key] = { p_yes: yes };
    } else {
      if (
        answer === null ||
        answer === undefined ||
        (typeof answer !== 'object' && typeof answer !== 'number')
      ) {
        throw new Error(`Invalid Clef answer: ${key}`);
      }
      if (typeof answer === 'number' && !Number.isFinite(answer)) {
        throw new Error(`Invalid Clef score: ${key}`);
      }
      answers[key] = answer;
    }
  }
  return answers;
}

async function sha256Hex(input: string): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(hashBuffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function askClef(
  env: Bindings,
  auditId: string,
  documentId: string | null,
  packName: keyof typeof CLEF_PACKS,
  state: any
): Promise<any> {
  const pack = CLEF_PACKS[packName];

  const { response } = await runWorkersAi<any>(env, {
    auditId,
    documentId,
    stage: `clef_${packName.toLowerCase()}`,
    modelId: pack.model,
    payload: {
      model: clefModelSelector(pack.model),
      state,
      questions: pack.questions,
    },
    maxRetries: 1,
    retryBaseDelayMs: 0,
  });

  const answers = validateClefAnswers(pack.questions, response?.answers);
  const stateSha = await sha256Hex(JSON.stringify(state));

  await env.AUDITSHOCK_DB.prepare(
    `INSERT INTO model_decisions (id, audit_id, document_id, question_pack, question_pack_version, model, state_sha256, answers_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      uuidv4(),
      auditId,
      documentId,
      packName,
      pack.version,
      pack.model,
      stateSha,
      JSON.stringify(answers)
    )
    .run();

  return answers;
}

export async function askClefImage(
  env: Bindings,
  auditId: string,
  documentId: string,
  image: { contentType: string; base64: string; filename?: string }
): Promise<any> {
  const pack = CLEF_PACKS.IMAGE_TRIAGE;

  const { response } = await runWorkersAi<any>(env, {
    auditId,
    documentId,
    pageNumber: 1,
    stage: 'clef_image_triage',
    modelId: pack.model,
    payload: {
      model: clefModelSelector(pack.model),
      state: image.filename ? { filename: image.filename } : {},
      images: [{ content_type: image.contentType, base64: image.base64 }],
      questions: pack.questions,
    },
    maxRetries: 1,
    retryBaseDelayMs: 0,
  });

  const answers = validateClefAnswers(pack.questions, response?.answers);
  const stateSha = await sha256Hex(`${documentId}:image:${image.base64.slice(0, 64)}`);

  await env.AUDITSHOCK_DB.prepare(
    `INSERT INTO model_decisions (id, audit_id, document_id, question_pack, question_pack_version, model, state_sha256, answers_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      uuidv4(),
      auditId,
      documentId,
      'IMAGE_TRIAGE',
      pack.version,
      pack.model,
      stateSha,
      JSON.stringify(answers)
    )
    .run();

  return answers;
}
