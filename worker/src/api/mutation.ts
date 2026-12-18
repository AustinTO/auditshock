import type { Context, Next } from 'hono';
import type { D1PreparedStatement } from '@cloudflare/workers-types';
import type { Bindings, Variables } from '../types/env';

type ApiContext = Context<{ Bindings: Bindings; Variables: Variables }>;

export class MutationConflict extends Error {}

export interface AtomicMutationOptions {
  isDelete?: boolean;
  enforceVersion?: boolean;
}

/**
 * Non-blocking optimistic concurrency middleware.
 * Replaces the global 15-minute EDITING lock so parallel uploads and rapid edits
 * never 409-collide, while still rejecting mutations during active analysis (`PROCESSING`)
 * or when an explicit `If-Match` version check fails.
 */
export async function auditMutationMiddleware(c: ApiContext, next: Next) {
  const match = /(?:^|\/)audits\/([^/]+)(?:\/|$)/.exec(c.req.path);
  if (
    !match ||
    !['POST', 'PATCH', 'PUT', 'DELETE'].includes(c.req.method) ||
    c.req.path.endsWith('/analyze') ||
    c.req.path.endsWith('/imports/preview') ||
    c.req.path.endsWith('/scenarios/evaluate') ||
    c.req.path.endsWith('/checkout')
  ) {
    return next();
  }

  const auditId = decodeURIComponent(match[1]!);
  const audit = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT id, status, inputs_version FROM audits WHERE id = ? AND user_id = ?'
  )
    .bind(auditId, c.get('userId'))
    .first<{ id: string; status: string; inputs_version: number }>();

  if (!audit) return c.json({ error: 'Not found' }, 404);
  if (audit.status === 'PROCESSING') {
    return c.json({ error: 'Analysis running' }, 409);
  }

  const ifMatch = c.req.header('If-Match')?.trim();
  let enforceVersion = false;
  let expectedVersion = Number(audit.inputs_version ?? 1);
  if (ifMatch) {
    const parsed = Number.parseInt(ifMatch.replace(/^"|"$/g, ''), 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      return c.json({ error: 'Invalid If-Match version header' }, 400);
    }
    if (parsed !== expectedVersion) {
      return c.json({ error: 'Audit changed during operation. Retry.' }, 409);
    }
    enforceVersion = true;
    expectedVersion = parsed;
  }

  c.set('mutationAuditId', auditId);
  c.set('mutationExpectedVersion', expectedVersion);
  c.set('mutationEnforceVersion', enforceVersion);

  await next();
}

/**
 * Executes audit mutations inside a single atomic D1 batch:
 * - Verifies ownership and non-PROCESSING status (plus optional inputs_version) inside the transaction.
 * - Increments `audits.inputs_version` without destructively wiping prior findings.
 */
export async function atomicMutation(
  c: ApiContext,
  statements: D1PreparedStatement[],
  options: AtomicMutationOptions = {}
) {
  const auditId = c.get('mutationAuditId');
  const expectedVersion = c.get('mutationExpectedVersion');
  const enforceVersion = options.enforceVersion ?? c.get('mutationEnforceVersion') ?? false;
  if (!auditId) throw new MutationConflict('Missing audit mutation context');

  const checkId = crypto.randomUUID();
  const check = enforceVersion
    ? c.env.AUDITSHOCK_DB.prepare(
        `INSERT INTO audit_mutation_checks (id, valid) SELECT ?, CASE WHEN EXISTS(
           SELECT id FROM audits WHERE id = ? AND user_id = ? AND status <> 'PROCESSING' AND inputs_version = ?
         ) THEN 1 ELSE 0 END`
      ).bind(checkId, auditId, c.get('userId'), expectedVersion ?? 1)
    : c.env.AUDITSHOCK_DB.prepare(
        `INSERT INTO audit_mutation_checks (id, valid) SELECT ?, CASE WHEN EXISTS(
           SELECT id FROM audits WHERE id = ? AND user_id = ? AND status <> 'PROCESSING'
         ) THEN 1 ELSE 0 END`
      ).bind(checkId, auditId, c.get('userId'));

  const trailing: D1PreparedStatement[] = [];
  if (!options.isDelete) {
    trailing.push(
      c.env.AUDITSHOCK_DB.prepare(
        'UPDATE audits SET inputs_version = inputs_version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
      ).bind(auditId)
    );
  }
  trailing.push(
    c.env.AUDITSHOCK_DB.prepare('DELETE FROM audit_mutation_checks WHERE id = ?').bind(checkId)
  );

  try {
    return await c.env.AUDITSHOCK_DB.batch([check, ...statements, ...trailing]);
  } catch (error) {
    const current = await c.env.AUDITSHOCK_DB.prepare(
      'SELECT status, inputs_version FROM audits WHERE id = ? AND user_id = ?'
    )
      .bind(auditId, c.get('userId'))
      .first<{ status: string; inputs_version: number }>();
    if (
      !current ||
      current.status === 'PROCESSING' ||
      (enforceVersion && Number(current.inputs_version) !== expectedVersion)
    ) {
      throw new MutationConflict('Audit changed during operation');
    }
    throw error;
  }
}
