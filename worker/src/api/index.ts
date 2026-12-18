import { Hono } from 'hono';
import { Bindings, Variables } from '../types/env';
import { auditMutationMiddleware, atomicMutation, MutationConflict } from './mutation';
import { authMiddleware } from './middleware';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { bodyLimit } from 'hono/body-limit';
import { normalizeName } from '../matching/normalize-name';
import { buildMergeVendorStatements, buildSplitVendorAliasStatements } from '../matching/aliases';
import { previewLedgerImport } from '../parsers/ledger';
import { importLedgerDocument } from '../analysis/audit';
import {
  buildForensicReport,
  evaluateRecoveryScenario,
  type ForensicAuditInput,
} from '../analysis/forensics';
import { listAllJurisdictions } from '../rules/registry';
import { buildEvidencePacketZip, type ExportDocumentArtifact } from '../export/packet';
import {
  createAuditRescueCheckoutSession,
  getAuditEntitlement,
  grantAuditRescueEntitlement,
  verifyStripeWebhookSignature,
} from '../billing/stripe';
import { drainObjectCleanup } from '../storage/cleanup';
import {
  bulkWorkDatesSchema,
  checkoutSchema,
  createAuditSchema,
  importCommitSchema,
  ledgerMappingSchema,
  mergeVendorsSchema,
  putRatesSchema,
  putWorksheetLinesSchema,
  scenarioEvaluateSchema,
  splitVendorAliasSchema,
  updateAuditSchema,
} from '../types/schema';

const coverageReviewSchema = z.object({
  vendor_id: z.string().min(1).max(128),
  named_insured: z.string().trim().min(1).max(500),
  effective_date: z.string(),
  expiration_date: z.string(),
  wc_section_present: z.boolean(),
  wc_coverage_indicated: z.boolean(),
});
const emailSchema = z.string().trim().toLowerCase().email().max(254);

const funnelEventSchema = z.strictObject({
  event_name: z.enum([
    'landing_view',
    'calculator_interacted',
    'state_checked',
    'cta_start_scan',
    'cta_bill_rescue',
    'otp_screen_opened',
    'checkout_clicked',
  ]),
  workflow_mode: z.enum(['PREP', 'BILL_RESCUE']).optional(),
  jurisdiction: z.string().trim().regex(/^[A-Za-z]{2}$/).optional(),
  utm_source: z.string().trim().max(64).regex(/^[a-zA-Z0-9._-]+$/).optional(),
  utm_campaign: z.string().trim().max(64).regex(/^[a-zA-Z0-9._-]+$/).optional(),
});

async function hash(value: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function loadForensicAuditInput(env: Bindings, audit: any): Promise<ForensicAuditInput> {
  const auditId = audit.id as string;
  const [vendorsRes, paymentsRes, coveragesRes, matchesRes, ratesRes, modifiersRes, linesRes] =
    await Promise.all([
      env.AUDITSHOCK_DB.prepare('SELECT id, canonical_name, normalized_name FROM vendors WHERE audit_id = ?')
        .bind(auditId)
        .all<any>(),
      env.AUDITSHOCK_DB.prepare(
        'SELECT id, vendor_id, source_document_id, amount_cents, payment_date, work_start_date, work_end_date, vendor_class_code FROM payments WHERE audit_id = ?'
      )
        .bind(auditId)
        .all<any>(),
      env.AUDITSHOCK_DB.prepare(
        "SELECT c.source_document_id, c.source_page_number, c.effective_date, c.expiration_date, m.vendor_id FROM coverage_records c JOIN vendor_matches m ON m.coverage_record_id = c.id WHERE c.audit_id = ? AND m.audit_id = ? AND m.status = 'CONFIRMED' AND c.review_status = 'CONFIRMED' AND c.wc_coverage_indicated = 1 AND c.wc_section_present = 1"
      )
        .bind(auditId, auditId)
        .all<any>(),
      env.AUDITSHOCK_DB.prepare(
        "SELECT vendor_id, coverage_record_id, deterministic_score, clef_probability FROM vendor_matches WHERE audit_id = ? AND status = 'NEEDS_REVIEW'"
      )
        .bind(auditId)
        .all<any>(),
      env.AUDITSHOCK_DB.prepare(
        'SELECT class_code, description, rate_micros_per_100, confirmed_by_user FROM policy_class_rates WHERE audit_id = ?'
      )
        .bind(auditId)
        .all<any>(),
      env.AUDITSHOCK_DB.prepare(
        'SELECT id, modifier_type, label, factor_micros, flat_cents, apply_order FROM policy_modifiers WHERE audit_id = ? ORDER BY apply_order ASC'
      )
        .bind(auditId)
        .all<any>(),
      env.AUDITSHOCK_DB.prepare(
        "SELECT * FROM carrier_charge_lines WHERE audit_id = ? AND review_status <> 'REJECTED' ORDER BY created_at ASC, id ASC"
      )
        .bind(auditId)
        .all<any>(),
    ]);

  return {
    audit,
    vendors: vendorsRes.results,
    payments: paymentsRes.results,
    confirmedCoverages: coveragesRes.results,
    pendingMatches: matchesRes.results,
    classRates: ratesRes.results,
    modifiers: modifiersRes.results.map((m: any) => ({
      id: m.id,
      modifierType: m.modifier_type,
      label: m.label,
      factorMicros: m.factor_micros,
      flatCents: m.flat_cents,
      applyOrder: Number(m.apply_order ?? 0),
    })),
    carrierLines: linesRes.results,
  };
}

export const api = new Hono<{ Bindings: Bindings; Variables: Variables }>();

api.use('/audits', bodyLimit({ maxSize: 4096 }));
api.use('/auth/*', bodyLimit({ maxSize: 4096 }));
api.use('/funnel/*', bodyLimit({ maxSize: 2048 }));
api.use('/webhooks/*', bodyLimit({ maxSize: 256 * 1024 }));
api.use('/audits/*', bodyLimit({ maxSize: 16 * 1024 * 1024 }));
api.onError((error, c) => {
  if (error instanceof MutationConflict) return c.json({ error: 'Audit changed during operation. Retry.' }, 409);
  if (error instanceof z.ZodError || error instanceof SyntaxError) return c.json({ error: 'Invalid request' }, 400);
  console.error('Request failed', error.name);
  return c.json({ error: 'Request failed. Please try again.' }, 500);
});

api.get('/jurisdictions', (c) => {
  const jurisdictions = listAllJurisdictions();
  return c.json({
    total: jurisdictions.length,
    supported_count: jurisdictions.filter((j) => j.supported).length,
    jurisdictions,
  });
});

api.post('/funnel/events', async (c) => {
  const body = funnelEventSchema.parse(await c.req.json());
  const now = Date.now();
  const windowEnd = (Math.floor(now / 900000) + 1) * 900000;
  const bucketKey = await hash('funnel:' + (c.req.header('CF-Connecting-IP') ?? 'local') + ':' + windowEnd);
  const limit = await c.env.AUDITSHOCK_DB.prepare(
    'INSERT INTO auth_request_limits (bucket_key, requests, expires_at) VALUES (?, 1, ?) ON CONFLICT(bucket_key) DO UPDATE SET requests = requests + 1 RETURNING requests'
  )
    .bind(bucketKey, windowEnd)
    .first<{ requests: number }>();
  if (!limit || limit.requests > 60) return c.json({ recorded: false }, 429);

  await c.env.AUDITSHOCK_DB.prepare(
    'INSERT INTO funnel_events (id, event_name, workflow_mode, jurisdiction, utm_source, utm_campaign) VALUES (?, ?, ?, ?, ?, ?)'
  )
    .bind(
      uuidv4(),
      body.event_name,
      body.workflow_mode ?? null,
      body.jurisdiction ? body.jurisdiction.toUpperCase() : null,
      body.utm_source ?? null,
      body.utm_campaign ?? null
    )
    .run();

  return c.json({ recorded: true }, 202);
});

api.post('/auth/request-otp', async (c) => {
  const { email } = z.object({ email: emailSchema }).parse(await c.req.json());
  const now = Date.now();
  const windowEnd = (Math.floor(now / 900000) + 1) * 900000;
  const bucketKey = await hash((c.req.header('CF-Connecting-IP') ?? 'local') + ':' + windowEnd);
  const limit = await c.env.AUDITSHOCK_DB.prepare(
    'INSERT INTO auth_request_limits (bucket_key, requests, expires_at) VALUES (?, 1, ?) ON CONFLICT(bucket_key) DO UPDATE SET requests = requests + 1 RETURNING requests'
  )
    .bind(bucketKey, windowEnd)
    .first<{ requests: number }>();
  if (!limit || limit.requests > 10) return c.json({ error: 'Too many login requests. Try again later.' }, 429);
  await c.env.AUDITSHOCK_DB.prepare('DELETE FROM auth_request_limits WHERE expires_at < ?').bind(now).run();
  await c.env.AUDITSHOCK_DB.prepare('DELETE FROM otp_codes WHERE expires_at < ?')
    .bind(new Date(now - 86400000).toISOString())
    .run();
  const emailLimit = await c.env.AUDITSHOCK_DB.prepare(
    'INSERT INTO auth_email_limits (email, next_request_at) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET next_request_at = excluded.next_request_at WHERE auth_email_limits.next_request_at <= ? RETURNING email'
  )
    .bind(email, now + 60000, now)
    .first();
  if (!emailLimit) return c.json({ error: 'Please wait before requesting another code' }, 429);
  await c.env.AUDITSHOCK_DB.prepare('DELETE FROM auth_email_limits WHERE next_request_at < ?')
    .bind(now - 86400000)
    .run();
  const recent = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT expires_at FROM otp_codes WHERE email = ? ORDER BY expires_at DESC LIMIT 1'
  )
    .bind(email)
    .first<{ expires_at: string }>();
  if (recent && Date.parse(recent.expires_at) > now + 14 * 60 * 1000) {
    return c.json({ error: 'Please wait before requesting another code' }, 429);
  }
  const random = new Uint32Array(1);
  do {
    crypto.getRandomValues(random);
  } while (random[0]! >= 4294800000);
  const code = String(100000 + (random[0]! % 900000));
  const id = uuidv4();
  await c.env.AUDITSHOCK_DB.batch([
    c.env.AUDITSHOCK_DB.prepare('UPDATE otp_codes SET used = 1 WHERE email = ?').bind(email),
    c.env.AUDITSHOCK_DB.prepare('INSERT INTO otp_codes (id, email, code, expires_at) VALUES (?, ?, ?, ?)').bind(
      id,
      email,
      await hash(id + ':' + code),
      new Date(now + 15 * 60 * 1000).toISOString()
    ),
  ]);
  try {
    await c.env.EMAIL.send({
      from: c.env.EMAIL_FROM,
      to: email,
      subject: 'Your AuditShock Login Code',
      text: `Your AuditShock Login Code is: ${code}`,
    });
  } catch {
    await c.env.AUDITSHOCK_DB.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?').bind(id).run();
    return c.json({ error: 'Unable to deliver login code' }, 503);
  }
  return c.json({ success: true });
});

api.post('/auth/verify-otp', async (c) => {
  const { email, code } = z
    .object({ email: emailSchema, code: z.string().regex(/^\d{6}$/) })
    .parse(await c.req.json());
  const record = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT id, code, expires_at, attempts FROM otp_codes WHERE email = ? AND used = 0 ORDER BY expires_at DESC LIMIT 1'
  )
    .bind(email)
    .first<{ id: string; code: string; expires_at: string; attempts: number }>();
  if (
    !record ||
    record.attempts >= 5 ||
    !Number.isFinite(Date.parse(record.expires_at)) ||
    Date.parse(record.expires_at) <= Date.now()
  ) {
    return c.json({ error: 'Invalid or expired code' }, 400);
  }
  const attempt = await c.env.AUDITSHOCK_DB.prepare(
    'UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ? AND used = 0 AND attempts < 5 RETURNING id'
  )
    .bind(record.id)
    .first();
  if (!attempt || (await hash(record.id + ':' + code)) !== record.code) {
    return c.json({ error: 'Invalid or expired code' }, 400);
  }
  const claimed = await c.env.AUDITSHOCK_DB.prepare(
    'UPDATE otp_codes SET used = 1 WHERE id = ? AND used = 0 RETURNING id'
  )
    .bind(record.id)
    .first();
  if (!claimed) return c.json({ error: 'Invalid or expired code' }, 400);
  await c.env.AUDITSHOCK_DB.prepare('INSERT INTO users (id, email) VALUES (?, ?) ON CONFLICT(email) DO NOTHING')
    .bind(uuidv4(), email)
    .run();
  const user = await c.env.AUDITSHOCK_DB.prepare('SELECT id FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string }>();
  if (!user) throw new Error('Unable to create user');
  const token = 'ashk_' + (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, '');
  await c.env.AUDITSHOCK_DB.prepare(
    'INSERT INTO sessions (id, token_hash, user_id, expires_at) VALUES (?, ?, ?, ?)'
  )
    .bind(uuidv4(), await hash(token), user.id, new Date(Date.now() + 30 * 86400000).toISOString())
    .run();
  return c.json({ token });
});

api.post('/webhooks/stripe', async (c) => {
  const secret = c.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) return c.json({ error: 'Stripe webhook not configured' }, 503);

  const rawBody = await c.req.text();
  const valid = await verifyStripeWebhookSignature(rawBody, c.req.header('Stripe-Signature'), secret);
  if (!valid) return c.json({ error: 'Invalid signature' }, 400);

  const event = JSON.parse(rawBody) as {
    type?: string;
    data?: {
      object?: {
        id?: string;
        payment_intent?: string | null;
        payment_status?: string;
        amount_total?: number | null;
        currency?: string | null;
        metadata?: { user_id?: string; audit_id?: string; tier?: string };
      };
    };
  };

  if (event.type === 'checkout.session.completed') {
    const session = event.data?.object;
    const userId = session?.metadata?.user_id;
    const auditId = session?.metadata?.audit_id;
    if (session?.payment_status === 'paid' && userId && auditId) {
      await grantAuditRescueEntitlement(c.env, {
        userId,
        auditId,
        paymentIntentId: session.payment_intent ?? null,
        checkoutSessionId: session.id ?? null,
        amountCents: session.amount_total ?? null,
        currency: session.currency ?? 'usd',
      });
    }
  }

  return c.json({ received: true });
});

// Protected routes
const protectedApi = new Hono<{ Bindings: Bindings; Variables: Variables }>();
protectedApi.use('*', authMiddleware);
protectedApi.use('*', auditMutationMiddleware);

protectedApi.post('/auth/logout', async (c) => {
  const token = c.req.header('Authorization')!.slice(7);
  await c.env.AUDITSHOCK_DB.prepare('DELETE FROM sessions WHERE token_hash = ? AND user_id = ?')
    .bind(await hash(token), c.get('userId'))
    .run();
  return c.json({ success: true });
});

protectedApi.get('/audits', async (c) => {
  const { results } = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT id, name, status, inputs_version, findings_inputs_version, jurisdiction, workflow_mode, created_at FROM audits WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 100'
  )
    .bind(c.get('userId'))
    .all();
  return c.json({ audits: results });
});

protectedApi.post('/audits', async (c) => {
  const userId = c.get('userId');
  const auditId = uuidv4();
  const body = createAuditSchema.parse(await c.req.json());

  await c.env.AUDITSHOCK_DB.prepare(
    `INSERT INTO audits (id, user_id, status, name, policy_period_start, policy_period_end, jurisdiction, workflow_mode)
     VALUES (?, ?, 'DRAFT', ?, ?, ?, ?, ?)`
  )
    .bind(
      auditId,
      userId,
      body.name || null,
      body.policy_period_start || null,
      body.policy_period_end || null,
      (body.jurisdiction || 'SC').toUpperCase(),
      body.workflow_mode || 'PREP'
    )
    .run();

  return c.json({ auditId, status: 'DRAFT' });
});

protectedApi.get('/audits/:auditId', async (c) => {
  const auditId = c.req.param('auditId');
  const userId = c.get('userId');

  const result = await c.env.AUDITSHOCK_DB.prepare('SELECT * FROM audits WHERE id = ? AND user_id = ?')
    .bind(auditId, userId)
    .first();

  if (!result) return c.json({ error: 'Not found' }, 404);
  return c.json({ audit: result });
});

protectedApi.post('/audits/:auditId/documents', async (c) => {
  const auditId = c.req.param('auditId');
  const userId = c.get('userId');

  const audit = await c.env.AUDITSHOCK_DB.prepare('SELECT id, status FROM audits WHERE id = ? AND user_id = ?')
    .bind(auditId, userId)
    .first();
  if (!audit) return c.json({ error: 'Not found' }, 404);
  if (audit.status === 'PROCESSING') return c.json({ error: 'Analysis running' }, 409);

  let body;
  try {
    body = await c.req.parseBody();
  } catch {
    return c.json({ error: 'Invalid multipart upload' }, 400);
  }
  const file = body['file'];
  if (!(file instanceof File)) return c.json({ error: 'No file provided' }, 400);
  if (file.name.length > 255 || /[\/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(file.name)) {
    return c.json({ error: 'Invalid filename' }, 400);
  }
  if (file.size === 0) return c.json({ error: 'Empty file' }, 400);
  if (!/\.(csv|xlsx|pdf|png|jpe?g|webp|txt|md)$/i.test(file.name)) {
    return c.json({ error: 'Unsupported file format' }, 415);
  }
  const inventory = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT COUNT(*) AS count, COALESCE(SUM(size_bytes),0) AS bytes FROM documents WHERE audit_id = ?'
  )
    .bind(auditId)
    .first<{ count: number; bytes: number }>();
  if (inventory && (inventory.count >= 50 || inventory.bytes + file.size > 100 * 1024 * 1024)) {
    return c.json({ error: 'Audit limit: 50 documents or 100 MB' }, 413);
  }
  if (file.size > 15 * 1024 * 1024) return c.json({ error: 'File exceeds 15MB limit' }, 400);

  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  const extension = file.name.split('.').pop()!.toLowerCase();
  const prefix = (...signature: number[]) => signature.every((value, index) => bytes[index] === value);
  if (
    (extension === 'pdf' && !new TextDecoder().decode(bytes.slice(0, 1024)).includes('%PDF-')) ||
    (extension === 'xlsx' && !prefix(80, 75, 3, 4)) ||
    (extension === 'png' && !prefix(137, 80, 78, 71, 13, 10, 26, 10)) ||
    (['jpg', 'jpeg'].includes(extension) && !prefix(255, 216, 255)) ||
    (extension === 'webp' &&
      (!prefix(82, 73, 70, 70) || new TextDecoder().decode(bytes.slice(8, 12)) !== 'WEBP'))
  ) {
    return c.json({ error: 'File content does not match its format' }, 415);
  }
  if (['csv', 'txt', 'md'].includes(extension)) {
    try {
      if (new TextDecoder('utf-8', { fatal: true }).decode(bytes).includes('\0')) throw new Error('Binary text');
    } catch {
      return c.json({ error: 'Text and CSV uploads must be UTF-8 text' }, 415);
    }
  }

  const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const sha256 = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  const docId = await hash(auditId + ':' + sha256);
  const objectKey = `audits/${auditId}/docs/${docId}-${crypto.randomUUID()}`;

  const existing = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT id, processing_status FROM documents WHERE audit_id = ? AND sha256 = ?'
  )
    .bind(auditId, sha256)
    .first<{ id: string; processing_status: string }>();
  if (existing) return c.json({ docId: existing.id, status: existing.processing_status });
  await c.env.AUDITSHOCK_DOCS.put(objectKey, arrayBuffer, {
    httpMetadata: { contentType: file.type },
  });

  let documentType = 'UNKNOWN';
  if (extension === 'csv' || extension === 'xlsx') documentType = 'VENDOR_LEDGER';

  try {
    await atomicMutation(c, [
      c.env.AUDITSHOCK_DB.prepare(
        `INSERT OR IGNORE INTO documents (id, audit_id, object_key, original_filename, mime_type, sha256, size_bytes, document_type, processing_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'UPLOADED')`
      ).bind(docId, auditId, objectKey, file.name, file.type, sha256, file.size, documentType),
    ]);
  } catch (error) {
    const saved = await c.env.AUDITSHOCK_DB.prepare('SELECT object_key FROM documents WHERE id = ?')
      .bind(docId)
      .first<{ object_key: string }>();
    if (saved?.object_key !== objectKey) await c.env.AUDITSHOCK_DOCS.delete(objectKey);
    throw error;
  }
  const saved = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT object_key, processing_status FROM documents WHERE id = ?'
  )
    .bind(docId)
    .first<{ object_key: string; processing_status: string }>();
  if (saved?.object_key !== objectKey) await c.env.AUDITSHOCK_DOCS.delete(objectKey);
  return c.json({ docId, status: saved?.processing_status ?? 'UPLOADED' });
});

protectedApi.get('/audits/:auditId/documents', async (c) => {
  const auditId = c.req.param('auditId');
  const userId = c.get('userId');

  const audit = await c.env.AUDITSHOCK_DB.prepare('SELECT id, status FROM audits WHERE id = ? AND user_id = ?')
    .bind(auditId, userId)
    .first();
  if (!audit) return c.json({ error: 'Not found' }, 404);

  const { results } = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT * FROM documents WHERE audit_id = ? ORDER BY created_at DESC'
  )
    .bind(auditId)
    .all();
  return c.json({ documents: results });
});

protectedApi.get('/audits/:auditId/documents/:docId/pages', async (c) => {
  const auditId = c.req.param('auditId');
  const userId = c.get('userId');

  const audit = await c.env.AUDITSHOCK_DB.prepare('SELECT id FROM audits WHERE id = ? AND user_id = ?')
    .bind(auditId, userId)
    .first();
  if (!audit) return c.json({ error: 'Not found' }, 404);

  const doc = await c.env.AUDITSHOCK_DB.prepare('SELECT id FROM documents WHERE id = ? AND audit_id = ?')
    .bind(c.req.param('docId'), auditId)
    .first();
  if (!doc) return c.json({ error: 'Not found' }, 404);

  const { results } = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT * FROM document_pages WHERE audit_id = ? AND document_id = ? ORDER BY page_number ASC'
  )
    .bind(auditId, c.req.param('docId'))
    .all();
  return c.json({ pages: results });
});

protectedApi.post('/audits/:auditId/imports/preview', async (c) => {
  const auditId = c.req.param('auditId');
  const userId = c.get('userId');
  const audit = await c.env.AUDITSHOCK_DB.prepare('SELECT id FROM audits WHERE id = ? AND user_id = ?')
    .bind(auditId, userId)
    .first();
  if (!audit) return c.json({ error: 'Not found' }, 404);

  const contentType = c.req.header('Content-Type') ?? '';
  let filename = '';
  let mimeType = '';
  let bytes: Uint8Array;
  let sheetName: string | undefined;
  let mapping: z.infer<typeof ledgerMappingSchema> | undefined;

  if (contentType.includes('multipart/form-data')) {
    let form;
    try {
      form = await c.req.parseBody();
    } catch {
      return c.json({ error: 'Invalid multipart upload' }, 400);
    }
    const file = form['file'];
    if (!(file instanceof File)) return c.json({ error: 'No file provided' }, 400);
    if (!/\.(csv|xlsx)$/i.test(file.name)) return c.json({ error: 'Unsupported ledger format' }, 415);
    filename = file.name;
    mimeType = file.type;
    bytes = new Uint8Array(await file.arrayBuffer());
    if (typeof form['sheet_name'] === 'string' && form['sheet_name'].trim()) {
      sheetName = form['sheet_name'].trim();
    }
    if (typeof form['mapping'] === 'string' && form['mapping'].trim()) {
      mapping = ledgerMappingSchema.parse(JSON.parse(form['mapping']));
    }
  } else {
    const body = importCommitSchema.parse(await c.req.json());
    const doc = await c.env.AUDITSHOCK_DB.prepare(
      'SELECT original_filename, mime_type, object_key FROM documents WHERE id = ? AND audit_id = ?'
    )
      .bind(body.document_id, auditId)
      .first<{ original_filename: string; mime_type: string; object_key: string }>();
    if (!doc) return c.json({ error: 'Not found' }, 404);
    const object = await c.env.AUDITSHOCK_DOCS.get(doc.object_key);
    if (!object) return c.json({ error: 'Document unavailable' }, 404);
    filename = doc.original_filename;
    mimeType = doc.mime_type;
    bytes = new Uint8Array(await object.arrayBuffer());
    sheetName = body.sheet_name;
    mapping = body.mapping;
  }

  try {
    const preview = await previewLedgerImport({
      filename,
      mimeType,
      bytes,
      ...(sheetName ? { sheetName } : {}),
      ...(mapping ? { mapping } : {}),
    });
    return c.json({
      format: preview.format,
      sheetNames: preview.sheetNames,
      sheetName: preview.sheetName,
      headerRowIndex: preview.headerRowIndex,
      headers: preview.headers,
      mapping: preview.mapping,
      summary: preview.summary,
      sampleRows: preview.rows.slice(0, 20),
      skippedRows: preview.skippedRows,
      rejectedRows: preview.rejectedRows,
    });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : 'Unable to parse ledger' }, 400);
  }
});

protectedApi.post('/audits/:auditId/imports/commit', async (c) => {
  const auditId = c.req.param('auditId');
  const body = importCommitSchema.parse(await c.req.json());
  const doc = await c.env.AUDITSHOCK_DB.prepare('SELECT * FROM documents WHERE id = ? AND audit_id = ?')
    .bind(body.document_id, auditId)
    .first<any>();
  if (!doc) return c.json({ error: 'Not found' }, 404);

  try {
    const preview = await importLedgerDocument(c.env, auditId, doc, {
      ...(body.sheet_name ? { sheetName: body.sheet_name } : {}),
      ...(body.mapping ? { mapping: body.mapping } : {}),
    });
    await atomicMutation(c, []);
    return c.json({
      success: true,
      document_id: body.document_id,
      summary: preview.summary,
      skippedRows: preview.skippedRows,
    });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : 'Unable to import ledger' }, 400);
  }
});

protectedApi.post('/audits/:auditId/vendors/merge', async (c) => {
  const auditId = c.req.param('auditId');
  const body = mergeVendorsSchema.parse(await c.req.json());
  const target = await c.env.AUDITSHOCK_DB.prepare('SELECT id FROM vendors WHERE id = ? AND audit_id = ?')
    .bind(body.target_vendor_id, auditId)
    .first();
  if (!target) return c.json({ error: 'Target vendor not found' }, 404);

  const uniqueSources = [...new Set(body.source_vendor_ids.filter((id) => id !== body.target_vendor_id))];
  if (!uniqueSources.length) return c.json({ error: 'Provide at least one distinct source vendor' }, 400);

  const existingSources = await c.env.AUDITSHOCK_DB.prepare(
    `SELECT id FROM vendors WHERE audit_id = ? AND id IN (${uniqueSources.map(() => '?').join(',')})`
  )
    .bind(auditId, ...uniqueSources)
    .all();
  if (existingSources.results.length !== uniqueSources.length) {
    return c.json({ error: 'One or more source vendors not found' }, 404);
  }

  const statements = buildMergeVendorStatements(c.env, auditId, body.target_vendor_id, uniqueSources);
  await atomicMutation(c, statements);
  return c.json({ success: true, target_vendor_id: body.target_vendor_id, merged_count: uniqueSources.length });
});

protectedApi.post('/audits/:auditId/vendors/split', async (c) => {
  const auditId = c.req.param('auditId');
  const body = splitVendorAliasSchema.parse(await c.req.json());
  const alias = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT id, vendor_id, raw_name, normalized_name FROM vendor_aliases WHERE id = ? AND audit_id = ?'
  )
    .bind(body.alias_id, auditId)
    .first<{ id: string; vendor_id: string; raw_name: string; normalized_name: string }>();
  if (!alias) return c.json({ error: 'Vendor alias not found' }, 404);

  const siblingCount = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT COUNT(*) AS count FROM vendor_aliases WHERE audit_id = ? AND vendor_id = ?'
  )
    .bind(auditId, alias.vendor_id)
    .first<{ count: number }>();
  if ((siblingCount?.count ?? 0) <= 1) {
    return c.json({ error: 'Cannot split the only alias on a vendor' }, 400);
  }

  const { results: vendorPayments } = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT id, source_vendor_name FROM payments WHERE audit_id = ? AND vendor_id = ?'
  )
    .bind(auditId, alias.vendor_id)
    .all<{ id: string; source_vendor_name: string | null }>();

  const matchingPaymentIds = vendorPayments
    .filter((p) => normalizeName(p.source_vendor_name) === alias.normalized_name)
    .map((p) => p.id);

  const newVendorId = uuidv4();
  const canonicalName = body.canonical_name ?? alias.raw_name;
  const statements = buildSplitVendorAliasStatements(
    c.env,
    auditId,
    alias,
    newVendorId,
    canonicalName,
    matchingPaymentIds
  );
  await atomicMutation(c, statements);
  return c.json({
    success: true,
    new_vendor_id: newVendorId,
    reassigned_payments: matchingPaymentIds.length,
  });
});

protectedApi.post('/audits/:auditId/payments/bulk-work-dates', async (c) => {
  const auditId = c.req.param('auditId');
  const body = bulkWorkDatesSchema.parse(await c.req.json());

  let targetPayments: Array<{ id: string; payment_date: string | null }>;
  if (body.payment_ids?.length) {
    const uniqueIds = [...new Set(body.payment_ids)];
    const { results } = await c.env.AUDITSHOCK_DB.prepare(
      `SELECT id, payment_date FROM payments WHERE audit_id = ? AND id IN (${uniqueIds.map(() => '?').join(',')})`
    )
      .bind(auditId, ...uniqueIds)
      .all<{ id: string; payment_date: string | null }>();
    targetPayments = results;
  } else {
    const { results } = await c.env.AUDITSHOCK_DB.prepare(
      'SELECT id, payment_date FROM payments WHERE audit_id = ? AND vendor_id = ?'
    )
      .bind(auditId, body.vendor_id!)
      .all<{ id: string; payment_date: string | null }>();
    targetPayments = results;
  }

  if (!targetPayments.length) return c.json({ error: 'No matching payments found' }, 404);

  const statements = [];
  let updated = 0;

  if (body.use_payment_date_as_work_date) {
    for (const payment of targetPayments) {
      if (!payment.payment_date) continue;
      updated++;
      statements.push(
        c.env.AUDITSHOCK_DB.prepare(
          "UPDATE payments SET work_start_date = ?, work_end_date = ?, work_date_source = 'USER_BULK' WHERE id = ? AND audit_id = ?"
        ).bind(payment.payment_date, payment.payment_date, payment.id, auditId)
      );
    }
    if (!statements.length) {
      return c.json({ error: 'Selected payments do not have payment dates to confirm' }, 400);
    }
  } else {
    updated = targetPayments.length;
    const ids = targetPayments.map((p) => p.id);
    for (let offset = 0; offset < ids.length; offset += 50) {
      const chunk = ids.slice(offset, offset + 50);
      statements.push(
        c.env.AUDITSHOCK_DB.prepare(
          `UPDATE payments SET work_start_date = ?, work_end_date = ?, work_date_source = 'USER_BULK' WHERE audit_id = ? AND id IN (${chunk.map(() => '?').join(',')})`
        ).bind(body.work_start_date!, body.work_end_date!, auditId, ...chunk)
      );
    }
  }

  await atomicMutation(c, statements);
  return c.json({ success: true, updated_count: updated });
});

protectedApi.put('/audits/:auditId/rates', async (c) => {
  const auditId = c.req.param('auditId');
  const body = putRatesSchema.parse(await c.req.json());

  const statements = [
    c.env.AUDITSHOCK_DB.prepare('DELETE FROM policy_class_rates WHERE audit_id = ?').bind(auditId),
    c.env.AUDITSHOCK_DB.prepare('DELETE FROM policy_modifiers WHERE audit_id = ?').bind(auditId),
  ];

  for (const rate of body.class_rates) {
    const code = rate.class_code.trim().toUpperCase();
    statements.push(
      c.env.AUDITSHOCK_DB.prepare(
        `INSERT INTO policy_class_rates (id, audit_id, class_code, description, rate_micros_per_100, confirmed_by_user)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).bind(
        await hash(`${auditId}:rate:${code}`),
        auditId,
        code,
        rate.description ?? null,
        rate.rate_micros_per_100,
        rate.confirmed_by_user ? 1 : 0
      )
    );
  }

  for (const [index, mod] of body.modifiers.entries()) {
    statements.push(
      c.env.AUDITSHOCK_DB.prepare(
        `INSERT INTO policy_modifiers (id, audit_id, modifier_type, label, factor_micros, flat_cents, apply_order, confirmed_by_user)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        await hash(`${auditId}:mod:${index}:${mod.modifier_type}:${mod.apply_order}`),
        auditId,
        mod.modifier_type,
        mod.label ?? null,
        mod.factor_micros ?? null,
        mod.flat_cents ?? null,
        mod.apply_order,
        mod.confirmed_by_user ? 1 : 0
      )
    );
  }

  await atomicMutation(c, statements);
  return c.json({
    success: true,
    class_rates_count: body.class_rates.length,
    modifiers_count: body.modifiers.length,
  });
});

protectedApi.put('/audits/:auditId/worksheet-lines', async (c) => {
  const auditId = c.req.param('auditId');
  const body = putWorksheetLinesSchema.parse(await c.req.json());

  const statements = [
    c.env.AUDITSHOCK_DB.prepare('DELETE FROM carrier_charge_lines WHERE audit_id = ?').bind(auditId),
  ];

  for (const [index, line] of body.lines.entries()) {
    const lineId =
      line.id ?? (await hash(`${auditId}:wsline:${index}:${line.raw_label}:${line.billed_exposure_cents}`));
    statements.push(
      c.env.AUDITSHOCK_DB.prepare(
        `INSERT INTO carrier_charge_lines
         (id, audit_id, source_document_id, source_page_number, vendor_id, raw_label, class_code, work_start_date, work_end_date, billed_exposure_cents, billed_rate_micros_per_100, billed_premium_cents, review_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        lineId,
        auditId,
        line.source_document_id ?? null,
        line.source_page_number ?? null,
        line.vendor_id ?? null,
        line.raw_label,
        line.class_code?.trim().toUpperCase() ?? null,
        line.work_start_date ?? null,
        line.work_end_date ?? null,
        line.billed_exposure_cents,
        line.billed_rate_micros_per_100 ?? null,
        line.billed_premium_cents ?? null,
        line.review_status
      )
    );
  }

  await atomicMutation(c, statements);
  return c.json({ success: true, lines_count: body.lines.length });
});

protectedApi.get('/audits/:auditId/forensics', async (c) => {
  const auditId = c.req.param('auditId');
  const userId = c.get('userId');
  const audit = await c.env.AUDITSHOCK_DB.prepare('SELECT * FROM audits WHERE id = ? AND user_id = ?')
    .bind(auditId, userId)
    .first<any>();
  if (!audit) return c.json({ error: 'Not found' }, 404);

  const forensicInput = await loadForensicAuditInput(c.env, audit);
  const report = buildForensicReport(forensicInput);
  const entitlement = await getAuditEntitlement(c.env, userId, auditId);

  return c.json({
    entitlement,
    report,
    jurisdiction_profile: report.jurisdictionProfile,
    class_rates: forensicInput.classRates,
    modifiers: forensicInput.modifiers,
    carrier_lines: forensicInput.carrierLines,
  });
});

protectedApi.post('/audits/:auditId/scenarios/evaluate', async (c) => {
  const auditId = c.req.param('auditId');
  const userId = c.get('userId');
  const audit = await c.env.AUDITSHOCK_DB.prepare('SELECT * FROM audits WHERE id = ? AND user_id = ?')
    .bind(auditId, userId)
    .first<any>();
  if (!audit) return c.json({ error: 'Not found' }, 404);

  const body = scenarioEvaluateSchema.parse(await c.req.json());
  const forensicInput = await loadForensicAuditInput(c.env, audit);
  const result = evaluateRecoveryScenario(forensicInput, {
    ...(body.assumed_covered_vendor_ids ? { assumedCoveredVendorIds: body.assumed_covered_vendor_ids } : {}),
    ...(body.removed_carrier_line_ids ? { removedCarrierLineIds: body.removed_carrier_line_ids } : {}),
    ...(body.override_rates_by_class ? { overrideRatesByClass: body.override_rates_by_class } : {}),
    ...(body.conditional_labor_percent_by_vendor
      ? { conditionalLaborPercentByVendor: body.conditional_labor_percent_by_vendor }
      : {}),
  });

  return c.json(result);
});

protectedApi.get('/audits/:auditId/entitlement', async (c) => {
  const auditId = c.req.param('auditId');
  const userId = c.get('userId');
  const audit = await c.env.AUDITSHOCK_DB.prepare('SELECT id FROM audits WHERE id = ? AND user_id = ?')
    .bind(auditId, userId)
    .first();
  if (!audit) return c.json({ error: 'Not found' }, 404);

  return c.json(await getAuditEntitlement(c.env, userId, auditId));
});

protectedApi.post('/audits/:auditId/checkout', async (c) => {
  const auditId = c.req.param('auditId');
  const userId = c.get('userId');
  const audit = await c.env.AUDITSHOCK_DB.prepare('SELECT id, name FROM audits WHERE id = ? AND user_id = ?')
    .bind(auditId, userId)
    .first<{ id: string; name: string | null }>();
  if (!audit) return c.json({ error: 'Not found' }, 404);

  const body = checkoutSchema.parse(await c.req.json().catch(() => ({})));
  const origin = c.env.WEB_APP_ORIGIN?.trim() || 'https://auditshock.app.puphr.com';
  try {
    const session = await createAuditRescueCheckoutSession(c.env, {
      userId,
      auditId,
      auditName: audit.name || 'Workers Comp Audit',
      successUrl: body.success_url ?? `${origin}/?audit=${auditId}&checkout=success`,
      cancelUrl: body.cancel_url ?? `${origin}/?audit=${auditId}&checkout=cancelled`,
    });
    return c.json(session);
  } catch (error) {
    return c.json(
      { error: error instanceof Error ? error.message : 'Unable to start checkout' },
      503
    );
  }
});

protectedApi.get('/audits/:auditId/export', async (c) => {
  const auditId = c.req.param('auditId');
  const userId = c.get('userId');
  const audit = await c.env.AUDITSHOCK_DB.prepare('SELECT * FROM audits WHERE id = ? AND user_id = ?')
    .bind(auditId, userId)
    .first<any>();
  if (!audit) return c.json({ error: 'Not found' }, 404);

  const entitlement = await getAuditEntitlement(c.env, userId, auditId);
  if (!entitlement.canExportPacket) {
    return c.json(
      {
        error: 'Audit Rescue unlock required to export the indexed Evidence Packet. Your raw uploaded files remain freely downloadable.',
        upgrade_required: true,
        tier: entitlement.tier,
      },
      402
    );
  }

  const forensicInput = await loadForensicAuditInput(c.env, audit);
  const report = buildForensicReport(forensicInput);

  const { results: docRows } = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT id, original_filename, object_key, document_type, processing_status FROM documents WHERE audit_id = ? ORDER BY created_at ASC, id ASC'
  )
    .bind(auditId)
    .all<any>();

  const artifacts: ExportDocumentArtifact[] = [];
  for (const doc of docRows) {
    const obj = await c.env.AUDITSHOCK_DOCS.get(doc.object_key);
    if (!obj) continue;
    artifacts.push({
      id: doc.id,
      original_filename: doc.original_filename,
      document_type: doc.document_type,
      processing_status: doc.processing_status,
      bytes: new Uint8Array(await obj.arrayBuffer()),
    });
  }

  const zipBytes = await buildEvidencePacketZip({
    auditName: audit.name || auditId,
    generatedAtIso: new Date().toISOString(),
    forensicInput,
    report,
    documents: artifacts,
  });

  const safeFileBase =
    (audit.name || 'auditshock-packet')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'auditshock-packet';

  return new Response(zipBytes.slice().buffer, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${safeFileBase}-evidence-packet.zip"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

protectedApi.post('/audits/:auditId/analyze', async (c) => {
  const auditId = c.req.param('auditId');
  const userId = c.get('userId');

  const audit = await c.env.AUDITSHOCK_DB.prepare('SELECT id, status FROM audits WHERE id = ? AND user_id = ?')
    .bind(auditId, userId)
    .first();
  if (!audit) return c.json({ error: 'Not found' }, 404);

  const documents = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT COUNT(*) AS count FROM documents WHERE audit_id = ?'
  )
    .bind(auditId)
    .first<{ count: number }>();
  if (!documents?.count) return c.json({ error: 'Upload documents before analysis' }, 400);
  const runId = crypto.randomUUID();
  const claim = await c.env.AUDITSHOCK_DB.batch([
    c.env.AUDITSHOCK_DB.prepare(
      "UPDATE audits SET status = 'PROCESSING', workflow_id = ?, mutation_lease_id = NULL, mutation_expires_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status <> 'PROCESSING' RETURNING id"
    ).bind(runId, auditId),
    c.env.AUDITSHOCK_DB.prepare(
      'DELETE FROM findings WHERE audit_id = ? AND EXISTS(SELECT id FROM audits WHERE id = ? AND workflow_id = ?)'
    ).bind(auditId, auditId, runId),
  ]);
  if (!claim[0]?.results.length) return c.json({ error: 'Analysis already running' }, 409);
  try {
    await c.env.AUDIT_WORKFLOW.create({ id: runId, params: { auditId, runId } });
  } catch (error) {
    await c.env.AUDITSHOCK_DB.prepare("UPDATE audits SET status = 'FAILED' WHERE id = ? AND workflow_id = ?")
      .bind(auditId, runId)
      .run();
    throw error;
  }

  return c.json({ status: 'PROCESSING' });
});

protectedApi.get('/audits/:auditId/status', async (c) => {
  const auditId = c.req.param('auditId');
  const userId = c.get('userId');

  const audit = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT status, inputs_version, findings_inputs_version FROM audits WHERE id = ? AND user_id = ?'
  )
    .bind(auditId, userId)
    .first<{ status: string; inputs_version: number; findings_inputs_version: number }>();
  if (!audit) return c.json({ error: 'Not found' }, 404);

  return c.json({
    status: audit.status,
    inputs_version: audit.inputs_version,
    findings_stale: Number(audit.findings_inputs_version ?? 0) < Number(audit.inputs_version ?? 1),
  });
});

protectedApi.get('/audits/:auditId/results', async (c) => {
  const auditId = c.req.param('auditId');
  const userId = c.get('userId');

  const audit = await c.env.AUDITSHOCK_DB.prepare('SELECT * FROM audits WHERE id = ? AND user_id = ?')
    .bind(auditId, userId)
    .first<any>();
  if (!audit) return c.json({ error: 'Not found' }, 404);

  const { results: vendors } = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT * FROM vendors WHERE audit_id = ?'
  )
    .bind(auditId)
    .all();
  const { results: aliases } = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT * FROM vendor_aliases WHERE audit_id = ?'
  )
    .bind(auditId)
    .all();
  const { results: payments } = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT * FROM payments WHERE audit_id = ?'
  )
    .bind(auditId)
    .all();
  const { results: findings } = await c.env.AUDITSHOCK_DB.prepare(
    "SELECT * FROM findings WHERE audit_id = ? AND EXISTS(SELECT id FROM audits WHERE id = findings.audit_id AND status IN ('COMPLETE','NEEDS_INPUT'))"
  )
    .bind(auditId)
    .all<any>();
  const { results: matches } = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT * FROM vendor_matches WHERE audit_id = ?'
  )
    .bind(auditId)
    .all();
  const { results: coverages } = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT * FROM coverage_records WHERE audit_id = ?'
  )
    .bind(auditId)
    .all();
  const { results: documents } = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT id, original_filename, processing_status, document_type, review_error FROM documents WHERE audit_id = ?'
  )
    .bind(auditId)
    .all<any>();
  const { results: pages } = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT * FROM document_pages WHERE audit_id = ? ORDER BY document_id, page_number ASC'
  )
    .bind(auditId)
    .all();
  const aiUsage = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT COUNT(*) AS call_count, COALESCE(SUM(passes), 0) AS total_passes, COALESCE(SUM(input_tokens), 0) AS total_input_tokens, COALESCE(SUM(output_tokens), 0) AS total_output_tokens, COALESCE(SUM(estimated_cost_micros), 0) AS total_cost_micros FROM ai_usage_ledger WHERE audit_id = ?'
  )
    .bind(auditId)
    .first();
  const entitlement = await getAuditEntitlement(c.env, userId, auditId);

  let preliminaryExposureCents = 0;
  let preliminaryPremiumCents: number | null = 0;
  let verifiedExposureCents: number | null = findings.length ? 0 : null;
  let verifiedPremiumCents: number | null = findings.length ? 0 : null;

  for (const finding of findings) {
    try {
      const details = JSON.parse(finding.data_json ?? '{}');
      const prelim = details.preliminaryEstimate;
      if (prelim && typeof prelim.totalExposureCents === 'number') {
        preliminaryExposureCents += prelim.totalExposureCents;
        if (typeof prelim.estimatedPremiumImpactCents === 'number' && preliminaryPremiumCents !== null) {
          preliminaryPremiumCents += prelim.estimatedPremiumImpactCents;
        } else {
          preliminaryPremiumCents = null;
        }
      }
      const verified = details.estimate;
      if (verified && typeof verified.totalExposureCents === 'number' && verifiedExposureCents !== null) {
        verifiedExposureCents += verified.totalExposureCents;
        if (typeof verified.estimatedPremiumImpactCents === 'number' && verifiedPremiumCents !== null) {
          verifiedPremiumCents += verified.estimatedPremiumImpactCents;
        }
      } else {
        verifiedExposureCents = null;
        verifiedPremiumCents = null;
      }
    } catch {
      verifiedExposureCents = null;
      verifiedPremiumCents = null;
    }
  }

  const findingsStale = Number(audit.findings_inputs_version ?? 0) < Number(audit.inputs_version ?? 1);
  return c.json({
    documents,
    pages,
    audit,
    entitlement,
    findings_stale: findingsStale,
    summary: {
      preliminary_exposure_cents: preliminaryExposureCents,
      preliminary_premium_cents: preliminaryPremiumCents,
      verified_exposure_cents: verifiedExposureCents,
      verified_premium_cents: verifiedPremiumCents,
      unverified_payment_count: payments.filter((p: any) => !p.work_start_date || !p.work_end_date).length,
      pending_review_documents: documents.filter((d) => d.processing_status !== 'PROCESSED').length,
    },
    ai_usage: aiUsage ?? {
      call_count: 0,
      total_passes: 0,
      total_input_tokens: 0,
      total_output_tokens: 0,
      total_cost_micros: 0,
    },
    vendors,
    aliases,
    payments,
    findings,
    matches,
    coverages,
  });
});

protectedApi.patch('/audits/:auditId', async (c) => {
  const body = updateAuditSchema.parse(await c.req.json());
  const auditId = c.req.param('auditId');
  const audit = await c.env.AUDITSHOCK_DB.prepare('SELECT * FROM audits WHERE id = ? AND user_id = ?')
    .bind(auditId, c.get('userId'))
    .first<any>();
  if (!audit) return c.json({ error: 'Not found' }, 404);
  if (audit.status === 'PROCESSING') return c.json({ error: 'Analysis running' }, 409);
  const merged = { ...audit, ...body };
  createAuditSchema.parse({
    name: merged.name ?? undefined,
    policy_period_start: merged.policy_period_start ?? undefined,
    policy_period_end: merged.policy_period_end ?? undefined,
    jurisdiction: merged.jurisdiction ?? undefined,
    workflow_mode: merged.workflow_mode ?? undefined,
  });
  if (
    body.assumptions_confirmed &&
    (merged.exposure_basis !== 'FULL_VENDOR_PAYMENTS' || merged.wc_rate_micros_per_100 == null)
  ) {
    return c.json({ error: 'Set supported exposure basis and rate before confirming' }, 400);
  }
  const changesAssumptions = [
    'policy_period_start',
    'policy_period_end',
    'exposure_basis',
    'wc_rate_micros_per_100',
  ].some((key) => key in body);
  const confirmedAt =
    body.assumptions_confirmed === true
      ? new Date().toISOString()
      : body.assumptions_confirmed === false || changesAssumptions
        ? null
        : audit.assumptions_confirmed_at;
  await atomicMutation(c, [
    c.env.AUDITSHOCK_DB.prepare(
      'UPDATE audits SET name = ?, policy_period_start = ?, policy_period_end = ?, exposure_basis = ?, wc_rate_micros_per_100 = ?, assumptions_confirmed_at = ?, jurisdiction = ?, workflow_mode = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).bind(
      merged.name ?? null,
      merged.policy_period_start ?? null,
      merged.policy_period_end ?? null,
      merged.exposure_basis ?? null,
      merged.wc_rate_micros_per_100 ?? null,
      confirmedAt ?? null,
      (merged.jurisdiction ?? 'SC').toUpperCase(),
      merged.workflow_mode ?? 'PREP',
      auditId
    ),
  ]);
  return c.json({ success: true });
});

async function editableAudit(c: any) {
  return c.env.AUDITSHOCK_DB.prepare('SELECT id, status FROM audits WHERE id = ? AND user_id = ?')
    .bind(c.req.param('auditId'), c.get('userId'))
    .first();
}

protectedApi.patch('/audits/:auditId/payments/:paymentId', async (c) => {
  const audit = await editableAudit(c);
  if (!audit) return c.json({ error: 'Not found' }, 404);
  if (audit.status === 'PROCESSING') return c.json({ error: 'Analysis running' }, 409);
  const body = z
    .object({
      work_start_date: z.string(),
      work_end_date: z.string(),
      excluded_reason: z.string().trim().max(250).nullable().optional(),
      vendor_class_code: z.string().trim().max(32).nullable().optional(),
    })
    .parse(await c.req.json());
  createAuditSchema.parse({ policy_period_start: body.work_start_date, policy_period_end: body.work_end_date });
  const result = await atomicMutation(c, [
    c.env.AUDITSHOCK_DB.prepare(
      "UPDATE payments SET work_start_date = ?, work_end_date = ?, work_date_source = 'USER_SINGLE', excluded_reason = COALESCE(?, excluded_reason), vendor_class_code = COALESCE(?, vendor_class_code) WHERE id = ? AND audit_id = ? RETURNING id"
    ).bind(
      body.work_start_date,
      body.work_end_date,
      body.excluded_reason ?? null,
      body.vendor_class_code?.trim().toUpperCase() ?? null,
      c.req.param('paymentId'),
      audit.id
    ),
  ]);
  if (!result[1]?.results.length) return c.json({ error: 'Not found' }, 404);
  return c.json({ success: true });
});

protectedApi.post('/audits/:auditId/coverage/:coverageId/confirm', async (c) => {
  const audit = await editableAudit(c);
  if (!audit) return c.json({ error: 'Not found' }, 404);
  if (audit.status === 'PROCESSING') return c.json({ error: 'Analysis running' }, 409);
  const body = coverageReviewSchema.parse(await c.req.json());
  createAuditSchema.parse({ policy_period_start: body.effective_date, policy_period_end: body.expiration_date });
  const coverage = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT source_document_id FROM coverage_records WHERE id = ? AND audit_id = ?'
  )
    .bind(c.req.param('coverageId'), audit.id)
    .first<{ source_document_id: string }>();
  const vendor = await c.env.AUDITSHOCK_DB.prepare('SELECT id FROM vendors WHERE id = ? AND audit_id = ?')
    .bind(body.vendor_id, audit.id)
    .first();
  if (!coverage || !vendor) return c.json({ error: 'Not found' }, 404);
  await atomicMutation(c, [
    c.env.AUDITSHOCK_DB.prepare(
      "UPDATE coverage_records SET named_insured = ?, normalized_named_insured = ?, effective_date = ?, expiration_date = ?, wc_section_present = ?, wc_coverage_indicated = ?, review_status = 'CONFIRMED' WHERE id = ? AND audit_id = ?"
    ).bind(
      body.named_insured,
      normalizeName(body.named_insured),
      body.effective_date,
      body.expiration_date,
      Number(body.wc_section_present),
      Number(body.wc_coverage_indicated),
      c.req.param('coverageId'),
      audit.id
    ),
    c.env.AUDITSHOCK_DB.prepare('DELETE FROM vendor_matches WHERE coverage_record_id = ? AND audit_id = ?').bind(
      c.req.param('coverageId'),
      audit.id
    ),
    c.env.AUDITSHOCK_DB.prepare(
      "INSERT INTO vendor_matches (id, audit_id, vendor_id, coverage_record_id, status, reason_json) VALUES (?, ?, ?, ?, 'CONFIRMED', ?)"
    ).bind(uuidv4(), audit.id, body.vendor_id, c.req.param('coverageId'), JSON.stringify({ rule: 'USER_CONFIRMED' })),
    c.env.AUDITSHOCK_DB.prepare(
      "UPDATE documents SET processing_status = 'PROCESSED', review_error = NULL WHERE id = ? AND audit_id = ?"
    ).bind(coverage.source_document_id, audit.id),
  ]);
  return c.json({ success: true });
});

protectedApi.post('/audits/:auditId/documents/:docId/coverage', async (c) => {
  const audit = await editableAudit(c);
  if (!audit) return c.json({ error: 'Not found' }, 404);
  const body = coverageReviewSchema.parse(await c.req.json());
  createAuditSchema.parse({ policy_period_start: body.effective_date, policy_period_end: body.expiration_date });
  const doc = await c.env.AUDITSHOCK_DB.prepare(
    "SELECT id FROM documents WHERE id = ? AND audit_id = ? AND processing_status = 'NEEDS_REVIEW'"
  )
    .bind(c.req.param('docId'), audit.id)
    .first();
  const vendor = await c.env.AUDITSHOCK_DB.prepare('SELECT id FROM vendors WHERE id = ? AND audit_id = ?')
    .bind(body.vendor_id, audit.id)
    .first();
  if (!doc || !vendor) {
    return c.json({ error: 'Document and vendor must belong to this audit and be ready for review' }, 400);
  }
  const coverageId = await hash(c.req.param('docId') + ':coverage');
  await atomicMutation(c, [
    c.env.AUDITSHOCK_DB.prepare(
      `INSERT INTO coverage_records (id,audit_id,source_document_id,named_insured,normalized_named_insured,effective_date,expiration_date,wc_section_present,wc_coverage_indicated,review_status)
       VALUES (?,?,?,?,?,?,?,?,?,'CONFIRMED') ON CONFLICT(id) DO UPDATE SET named_insured=excluded.named_insured,normalized_named_insured=excluded.normalized_named_insured,effective_date=excluded.effective_date,expiration_date=excluded.expiration_date,wc_section_present=excluded.wc_section_present,wc_coverage_indicated=excluded.wc_coverage_indicated,review_status='CONFIRMED'`
    ).bind(
      coverageId,
      audit.id,
      c.req.param('docId'),
      body.named_insured,
      normalizeName(body.named_insured),
      body.effective_date,
      body.expiration_date,
      Number(body.wc_section_present),
      Number(body.wc_coverage_indicated)
    ),
    c.env.AUDITSHOCK_DB.prepare('DELETE FROM vendor_matches WHERE audit_id = ? AND coverage_record_id = ?').bind(
      audit.id,
      coverageId
    ),
    c.env.AUDITSHOCK_DB.prepare(
      "INSERT INTO vendor_matches (id,audit_id,vendor_id,coverage_record_id,status,reason_json) VALUES (?,?,?,?,'CONFIRMED',?)"
    ).bind(uuidv4(), audit.id, body.vendor_id, coverageId, JSON.stringify({ rule: 'MANUAL_SOURCE_REVIEW' })),
    c.env.AUDITSHOCK_DB.prepare(
      "UPDATE documents SET document_type = 'coi', processing_status = 'PROCESSED', review_error = NULL WHERE id = ? AND audit_id = ?"
    ).bind(c.req.param('docId'), audit.id),
  ]);
  return c.json({ success: true, coverageId });
});

protectedApi.post('/audits/:auditId/documents/:docId/confirm', async (c) => {
  const audit = await editableAudit(c);
  if (!audit) return c.json({ error: 'Not found' }, 404);
  if (audit.status === 'PROCESSING') return c.json({ error: 'Analysis running' }, 409);
  z.object({ confirmed: z.literal(true) }).parse(await c.req.json());
  const coverage = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT id FROM coverage_records WHERE source_document_id = ? AND audit_id = ?'
  )
    .bind(c.req.param('docId'), audit.id)
    .first();
  if (coverage) return c.json({ error: 'Confirm extracted coverage and vendor match instead' }, 400);
  const result = await atomicMutation(c, [
    c.env.AUDITSHOCK_DB.prepare(
      "UPDATE documents SET processing_status = 'PROCESSED', review_error = NULL WHERE id = ? AND audit_id = ? AND processing_status = 'NEEDS_REVIEW' AND review_error IS NULL RETURNING id"
    ).bind(c.req.param('docId'), audit.id),
  ]);
  if (!result[1]?.results.length) return c.json({ error: 'Document is not ready for review' }, 400);
  return c.json({ success: true });
});

protectedApi.get('/audits/:auditId/documents/:docId/content', async (c) => {
  const audit = await editableAudit(c);
  if (!audit) return c.json({ error: 'Not found' }, 404);
  const doc = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT object_key, mime_type FROM documents WHERE id = ? AND audit_id = ?'
  )
    .bind(c.req.param('docId'), audit.id)
    .first<{ object_key: string; mime_type: string }>();
  if (!doc) return c.json({ error: 'Not found' }, 404);
  const object = await c.env.AUDITSHOCK_DOCS.get(doc.object_key);
  if (!object) return c.json({ error: 'Document unavailable' }, 404);
  return new Response(await object.arrayBuffer(), {
    headers: {
      'Content-Type': doc.mime_type || 'application/octet-stream',
      'Content-Disposition': 'attachment',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

protectedApi.delete('/audits/:auditId', async (c) => {
  const auditId = c.req.param('auditId');
  const userId = c.get('userId');

  const audit = await c.env.AUDITSHOCK_DB.prepare('SELECT id, status FROM audits WHERE id = ? AND user_id = ?')
    .bind(auditId, userId)
    .first();
  if (!audit) return c.json({ error: 'Not found' }, 404);

  if (audit.status === 'PROCESSING') return c.json({ error: 'Analysis running' }, 409);
  const { results } = await c.env.AUDITSHOCK_DB.prepare(
    'SELECT object_key, markdown_object_key FROM documents WHERE audit_id = ?'
  )
    .bind(auditId)
    .all();

  const keysToDelete = [
    ...new Set(
      results
        .flatMap((r: any) => [r.object_key, r.markdown_object_key])
        .filter((key): key is string => typeof key === 'string' && key.length > 0)
    ),
  ];
  const statements = [];
  for (let offset = 0; offset < keysToDelete.length; offset += 100) {
    const keys = keysToDelete.slice(offset, offset + 100);
    statements.push(
      c.env.AUDITSHOCK_DB.prepare(
        `INSERT OR IGNORE INTO object_cleanup (object_key) VALUES ${keys.map(() => '(?)').join(',')}`
      ).bind(...keys)
    );
  }
  statements.push(c.env.AUDITSHOCK_DB.prepare('DELETE FROM audits WHERE id = ?').bind(auditId));
  await atomicMutation(c, statements, { isDelete: true });
  let pending = true;
  try {
    pending = (await drainObjectCleanup(c.env)) > 0;
  } catch {
    console.error('Object cleanup deferred');
  }
  return c.json({ success: true, cleanupPending: pending }, pending ? 202 : 200);
});

api.route('/', protectedApi);
