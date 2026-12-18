import { v4 as uuidv4 } from 'uuid';
import type { Bindings } from '../types/env';

/**
 * Verified current Cloudflare Workers AI offerings (Cloudflare-hosted, Zero Data Retention).
 */
export const MODEL_CLEF_FLASH = '@cf/cloudflare/clef-flash' as const;
export const MODEL_CLEF_2 = '@cf/cloudflare/clef-2' as const;
export const MODEL_CLAIRIC_FLASH = '@cf/cloudflare/clairic-flash' as const;
export const MODEL_CLAIRIC = '@cf/cloudflare/clairic' as const;
export const MODEL_DEEPSEEK_V41_FLASH = '@cf/deepseek-ai/deepseek-v4.1-flash-1214' as const;
export const MODEL_LLAMA_33_70B_FALLBACK = '@cf/meta/llama-3.3-70b-instruct-fp8-fast' as const;

export type WorkersAiModelId =
  | typeof MODEL_CLEF_FLASH
  | typeof MODEL_CLEF_2
  | typeof MODEL_CLAIRIC_FLASH
  | typeof MODEL_CLAIRIC
  | typeof MODEL_DEEPSEEK_V41_FLASH
  | typeof MODEL_LLAMA_33_70B_FALLBACK;

interface ModelPricingUsdPerMillion {
  input: number;
  cachedInput: number;
  output: number;
}

const MODEL_PRICING: Record<WorkersAiModelId, ModelPricingUsdPerMillion> = {
  [MODEL_CLEF_FLASH]: { input: 0.038, cachedInput: 0.038, output: 0 },
  [MODEL_CLEF_2]: { input: 0.24, cachedInput: 0.24, output: 0 },
  [MODEL_CLAIRIC_FLASH]: { input: 0.10, cachedInput: 0.10, output: 0 },
  [MODEL_CLAIRIC]: { input: 0.24, cachedInput: 0.24, output: 0 },
  [MODEL_DEEPSEEK_V41_FLASH]: { input: 0.30, cachedInput: 0.006, output: 1.20 },
  [MODEL_LLAMA_33_70B_FALLBACK]: { input: 0.293, cachedInput: 0.293, output: 2.253 },
};

/** Default per-audit Workers AI spend caps in micro-dollars (1_000_000 = $1.00). */
export const SCREENING_BUDGET_MICROS = 1_000_000;
export const RESCUE_BUDGET_MICROS = 3_000_000;

export class AiBudgetExceededError extends Error {
  readonly spentMicros: number;
  readonly capMicros: number;

  constructor(spentMicros: number, capMicros: number) {
    super(`Per-audit AI budget cap exceeded (${spentMicros}/${capMicros} micro-USD)`);
    this.name = 'AiBudgetExceededError';
    this.spentMicros = spentMicros;
    this.capMicros = capMicros;
  }
}

export interface WorkersAiUsage {
  passes: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  estimatedCostMicros: number;
}

export function extractWorkersAiUsage(modelId: WorkersAiModelId, response: any): WorkersAiUsage {
  const usage = response?.usage ?? {};
  const passes = Math.max(1, Number.isFinite(Number(usage.passes)) ? Math.round(Number(usage.passes)) : 1);
  const cachedInputTokens = Math.max(
    0,
    Number.isFinite(Number(usage.cached_input_tokens ?? usage.prompt_tokens_details?.cached_tokens))
      ? Math.round(Number(usage.cached_input_tokens ?? usage.prompt_tokens_details?.cached_tokens))
      : 0
  );
  const rawInputTokens = Math.max(
    0,
    Number.isFinite(Number(usage.input_tokens ?? usage.prompt_tokens))
      ? Math.round(Number(usage.input_tokens ?? usage.prompt_tokens))
      : 0
  );
  const uncachedInputTokens = Math.max(0, rawInputTokens - cachedInputTokens);
  const outputTokens = Math.max(
    0,
    Number.isFinite(Number(usage.output_tokens ?? usage.completion_tokens))
      ? Math.round(Number(usage.output_tokens ?? usage.completion_tokens))
      : 0
  );

  const pricing = MODEL_PRICING[modelId];
  // Micro-dollars = tokens * (USD / 1_000_000) * 1_000_000 = tokens * pricing
  const estimatedCostMicros = Math.round(
    uncachedInputTokens * pricing.input +
      cachedInputTokens * pricing.cachedInput +
      outputTokens * pricing.output
  );

  return {
    passes,
    inputTokens: rawInputTokens,
    cachedInputTokens,
    outputTokens,
    estimatedCostMicros,
  };
}

export function buildGatewayOptions(env: Bindings): Record<string, unknown> {
  const gatewayId = env.AI_GATEWAY_ID?.trim();
  return gatewayId
    ? { gateway: { id: gatewayId, collectLog: false, skipCache: true, requestTimeoutMs: 60000 } }
    : {};
}

export async function getAuditAiSpendMicros(env: Bindings, auditId: string): Promise<number> {
  const stmt = env.AUDITSHOCK_DB?.prepare?.(
    'SELECT COALESCE(SUM(estimated_cost_micros), 0) AS total FROM ai_usage_ledger WHERE audit_id = ?'
  );
  if (!stmt) return 0;
  const bound = stmt.bind(auditId) as any;
  if (typeof bound.first !== 'function') return 0;
  const row = await bound.first();
  return Number(row?.total ?? 0);
}

export async function getAuditAiBudgetCapMicros(env: Bindings, auditId: string): Promise<number> {
  const stmt = env.AUDITSHOCK_DB?.prepare?.('SELECT workflow_mode FROM audits WHERE id = ?');
  if (!stmt) return SCREENING_BUDGET_MICROS;
  const bound = stmt.bind(auditId) as any;
  if (typeof bound.first !== 'function') return SCREENING_BUDGET_MICROS;
  const row = await bound.first();
  return row?.workflow_mode === 'BILL_RESCUE' ? RESCUE_BUDGET_MICROS : SCREENING_BUDGET_MICROS;
}

function isRetryableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /\b(429|500|502|503|504|rate limit|timeout|temporarily unavailable)\b/i.test(message);
}

export interface RunWorkersAiParams {
  auditId: string;
  documentId?: string | null;
  pageNumber?: number | null;
  stage: string;
  modelId: WorkersAiModelId;
  payload: Record<string, unknown>;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  recordLedger?: boolean;
}

export interface RunWorkersAiResult<T = any> {
  response: T;
  usage: WorkersAiUsage;
  elapsedMs: number;
}

export async function runWorkersAi<T = any>(
  env: Bindings,
  params: RunWorkersAiParams
): Promise<RunWorkersAiResult<T>> {
  const capMicros = await getAuditAiBudgetCapMicros(env, params.auditId);
  const spentMicros = await getAuditAiSpendMicros(env, params.auditId);
  if (spentMicros >= capMicros) {
    throw new AiBudgetExceededError(spentMicros, capMicros);
  }

  const maxRetries = params.maxRetries ?? 2;
  const retryBaseDelayMs = params.retryBaseDelayMs ?? 250;
  const options = buildGatewayOptions(env);

  let lastError: unknown;
  const started = performance.now();

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = (await (env.AI as any).run(params.modelId, params.payload, options)) as T;
      const elapsedMs = Math.max(0, Math.round(performance.now() - started));
      const usage = extractWorkersAiUsage(params.modelId, response);

      if (params.recordLedger !== false && env.AUDITSHOCK_DB?.prepare) {
        try {
          await env.AUDITSHOCK_DB.prepare(
            `INSERT INTO ai_usage_ledger
             (id, audit_id, document_id, page_number, stage, model_id, passes, input_tokens, cached_input_tokens, output_tokens, estimated_cost_micros, elapsed_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
              uuidv4(),
              params.auditId,
              params.documentId ?? null,
              params.pageNumber ?? null,
              params.stage,
              params.modelId,
              usage.passes,
              usage.inputTokens,
              usage.cachedInputTokens,
              usage.outputTokens,
              usage.estimatedCostMicros,
              elapsedMs
            )
            .run();
        } catch {
          // Do not mask a completed model response if ledger persistence fails in a minimal mock DB.
        }
      }

      return { response, usage, elapsedMs };
    } catch (error) {
      lastError = error;
      if (attempt < maxRetries && isRetryableError(error)) {
        if (retryBaseDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, retryBaseDelayMs * (attempt + 1)));
        }
        continue;
      }
      throw error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Workers AI request failed');
}
