import { getPlatformProxy } from 'wrangler';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

/**
 * Opt-in live Workers AI benchmark for Sprint 0:
 * Evaluates native PDF extraction via @cf/cloudflare/clairic-flash and @cf/cloudflare/clairic
 * directly against ECWA page 32 (no AI.toMarkdown flattening) and scores all 9 critical fields
 * against fixtures/public/ecwa-coi-2020.expected.json.
 *
 * Usage (from worker/):
 *   AUDITSHOCK_LIVE_AI=1 AUDITSHOCK_RUNS=1 npx esbuild scripts/live-clairic-smoke.ts \
 *     --bundle --platform=node --format=esm --packages=external \
 *     --outfile=/tmp/auditshock-live-clairic-smoke.mjs && node /tmp/auditshock-live-clairic-smoke.mjs
 */

if (process.env.AUDITSHOCK_LIVE_AI !== '1') {
  throw new Error('Explicit hosted public-data opt-in required (set AUDITSHOCK_LIVE_AI=1)');
}

const ECWA_SHA256 = '67e2e046c49fe47228aa107a9fd20c2303e621103a881a1ef610932fb682a2ad';
const ECWA_PDF_PATH = '/tmp/auditshock-ecwa-certificate.pdf';
const ECWA_PAGE_32_PATH = '/tmp/auditshock-ecwa-page-32.pdf';
const EXPECTED_PATH = resolve(process.cwd(), '../fixtures/public/ecwa-coi-2020.expected.json');
const OUTPUT_PATH = '/tmp/auditshock-live-clairic-result.json';

const USD_PER_M_INPUT: Record<string, number> = {
  '@cf/cloudflare/clairic-flash': 0.10,
  '@cf/cloudflare/clairic': 0.24,
};

const TRIAGE_FIELDS = {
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
};

const COI_FIELDS = {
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
};

type ExpectedCoi = {
  named_insured: string;
  certificate_holder: string;
  certificate_issue_date: string;
  workers_comp: {
    section_present: boolean;
    indicated: boolean;
    policy_number: string;
    effective_date: string;
    expiration_date: string;
    insurer_name: string;
  };
};

function normalizeText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function scoreCoiAnswers(answers: Record<string, any>, expected: ExpectedCoi) {
  const checks: Array<{ field: string; expected: unknown; actual: unknown; match: boolean }> = [
    {
      field: 'named_insured',
      expected: expected.named_insured,
      actual: answers.named_insured?.value ?? null,
      match: normalizeText(answers.named_insured?.value) === normalizeText(expected.named_insured),
    },
    {
      field: 'certificate_holder',
      expected: expected.certificate_holder,
      actual: answers.certificate_holder?.value ?? null,
      match: normalizeText(answers.certificate_holder?.value) === normalizeText(expected.certificate_holder),
    },
    {
      field: 'certificate_issue_date',
      expected: expected.certificate_issue_date,
      actual: answers.certificate_issue_date?.value ?? null,
      match: answers.certificate_issue_date?.value === expected.certificate_issue_date,
    },
    {
      field: 'workers_comp.section_present',
      expected: expected.workers_comp.section_present,
      actual: answers.wc_section_present?.value ?? null,
      match: answers.wc_section_present?.value === expected.workers_comp.section_present,
    },
    {
      field: 'workers_comp.indicated',
      expected: expected.workers_comp.indicated,
      actual: answers.wc_indicated?.value ?? null,
      match: answers.wc_indicated?.value === expected.workers_comp.indicated,
    },
    {
      field: 'workers_comp.policy_number',
      expected: expected.workers_comp.policy_number,
      actual: answers.wc_policy_number?.value ?? null,
      match: normalizeText(answers.wc_policy_number?.value) === normalizeText(expected.workers_comp.policy_number),
    },
    {
      field: 'workers_comp.effective_date',
      expected: expected.workers_comp.effective_date,
      actual: answers.wc_effective_date?.value ?? null,
      match: answers.wc_effective_date?.value === expected.workers_comp.effective_date,
    },
    {
      field: 'workers_comp.expiration_date',
      expected: expected.workers_comp.expiration_date,
      actual: answers.wc_expiration_date?.value ?? null,
      match: answers.wc_expiration_date?.value === expected.workers_comp.expiration_date,
    },
    {
      field: 'workers_comp.insurer_name',
      expected: expected.workers_comp.insurer_name,
      actual: answers.wc_insurer_name?.value ?? null,
      match: normalizeText(answers.wc_insurer_name?.value) === normalizeText(expected.workers_comp.insurer_name),
    },
  ];

  const correct = checks.filter((c) => c.match).length;
  const incorrectFields = checks.filter((c) => !c.match).map((c) => c.field);
  return { correct_critical_fields: correct, critical_fields: checks.length, incorrect_fields: incorrectFields, checks };
}

function summarizeUsage(modelId: string, usage: any) {
  const inputTokens = Number(usage?.input_tokens ?? usage?.prompt_tokens ?? 0);
  const passes = Number(usage?.passes ?? 1);
  const rate = USD_PER_M_INPUT[modelId] ?? 0;
  const estimatedUsd = Number(((inputTokens / 1_000_000) * rate).toFixed(6));
  return { input_tokens: inputTokens, passes, estimated_usd: estimatedUsd, raw: usage ?? null };
}

const source = await readFile(ECWA_PDF_PATH);
if (createHash('sha256').update(source).digest('hex') !== ECWA_SHA256) {
  throw new Error('ECWA public source SHA-256 mismatch');
}

execFileSync('pdfseparate', ['-f', '32', '-l', '32', ECWA_PDF_PATH, '/tmp/auditshock-ecwa-page-%d.pdf']);
const pageBytes = await readFile(ECWA_PAGE_32_PATH);
const pdfBase64 = pageBytes.toString('base64');
const expected: ExpectedCoi = JSON.parse(await readFile(EXPECTED_PATH, 'utf8'));

const runs = Math.min(5, Math.max(1, Number.parseInt(process.env.AUDITSHOCK_RUNS ?? '1', 10) || 1));
const gatewayId = process.env.AUDITSHOCK_AI_GATEWAY_ID?.trim();
const aiOptions = gatewayId
  ? { gateway: { id: gatewayId, collectLog: false, skipCache: true, requestTimeoutMs: 60000 } }
  : {};

await writeFile(
  '/tmp/auditshock-live-clairic.jsonc',
  JSON.stringify({ name: 'auditshock-clairic-benchmark', compatibility_date: '2026-10-06', ai: { binding: 'AI', remote: true } })
);

const platform = await getPlatformProxy({ configPath: '/tmp/auditshock-live-clairic.jsonc', persist: false });

async function runClairic(
  modelId: '@cf/cloudflare/clairic-flash' | '@cf/cloudflare/clairic',
  selector: 'clairic-flash' | 'clairic',
  fields: Record<string, unknown>
) {
  const started = performance.now();
  const response: any = await (platform.env.AI as any).run(
    modelId,
    {
      model: selector,
      documents: [{ content_type: 'application/pdf', base64: pdfBase64 }],
      fields,
    },
    aiOptions
  );
  const elapsedMs = Math.round(performance.now() - started);
  return {
    modelId,
    elapsedMs,
    truncated: Boolean(response?.truncated),
    usage: summarizeUsage(modelId, response?.usage),
    answers: response?.answers ?? {},
  };
}

try {
  const trials = [];
  for (let run = 1; run <= runs; run++) {
    const triage = await runClairic('@cf/cloudflare/clairic-flash', 'clairic-flash', TRIAGE_FIELDS);
    const flashExtract = await runClairic('@cf/cloudflare/clairic-flash', 'clairic-flash', COI_FIELDS);
    const fullExtract = await runClairic('@cf/cloudflare/clairic', 'clairic', COI_FIELDS);

    trials.push({
      run,
      triage: {
        elapsedMs: triage.elapsedMs,
        truncated: triage.truncated,
        usage: triage.usage,
        singlePassVerified: triage.usage.passes === 1,
        answers: triage.answers,
      },
      clairic_flash_extraction: {
        elapsedMs: flashExtract.elapsedMs,
        truncated: flashExtract.truncated,
        usage: flashExtract.usage,
        score: scoreCoiAnswers(flashExtract.answers, expected),
        answers: flashExtract.answers,
      },
      clairic_27b_extraction: {
        elapsedMs: fullExtract.elapsedMs,
        truncated: fullExtract.truncated,
        usage: fullExtract.usage,
        score: scoreCoiAnswers(fullExtract.answers, expected),
        answers: fullExtract.answers,
      },
    });
  }

  const report = {
    kind: 'ecwa-coi-page-32-clairic-benchmark',
    ran_at: new Date().toISOString(),
    source_sha256: ECWA_SHA256,
    page_bytes: pageBytes.byteLength,
    gateway_configured: Boolean(gatewayId),
    runs,
    baseline_toMarkdown_llama33_70b: {
      correct_critical_fields: 6,
      critical_fields: 9,
      incorrect_fields: ['named_insured', 'certificate_holder', 'workers_comp.insurer_name'],
    },
    trials,
  };

  await writeFile(OUTPUT_PATH, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error: any) {
  console.error(JSON.stringify({ stage: 'live-clairic-benchmark', error: error?.message, cause: error?.cause?.message }));
  process.exitCode = 1;
} finally {
  await platform.dispose();
}
