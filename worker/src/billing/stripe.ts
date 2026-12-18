import { v4 as uuidv4 } from 'uuid';
import type { Bindings } from '../types/env';

export const FREE_SCAN_VENDOR_LIMIT = 3;
export const DEFAULT_AUDIT_RESCUE_PRICE_CENTS = 9900; // $99.00 baseline one-time Audit Rescue test
const STRIPE_WEBHOOK_TOLERANCE_SECONDS = 300;

export interface AuditEntitlement {
  tier: 'FREE_SCAN' | 'AUDIT_RESCUE';
  canExportPacket: boolean;
  canViewUnlimitedVendors: boolean;
  freeVendorLimit: number;
  grantedAt: string | null;
}

export async function getAuditEntitlement(
  env: Bindings,
  userId: string,
  auditId: string
): Promise<AuditEntitlement> {
  const row = await env.AUDITSHOCK_DB.prepare(
    "SELECT tier, granted_at FROM entitlements WHERE user_id = ? AND audit_id = ? AND tier = 'AUDIT_RESCUE' ORDER BY granted_at DESC LIMIT 1"
  )
    .bind(userId, auditId)
    .first<{ tier: string; granted_at: string }>();

  if (row) {
    return {
      tier: 'AUDIT_RESCUE',
      canExportPacket: true,
      canViewUnlimitedVendors: true,
      freeVendorLimit: FREE_SCAN_VENDOR_LIMIT,
      grantedAt: row.granted_at,
    };
  }

  return {
    tier: 'FREE_SCAN',
    canExportPacket: false,
    canViewUnlimitedVendors: false,
    freeVendorLimit: FREE_SCAN_VENDOR_LIMIT,
    grantedAt: null,
  };
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function computeStripeHmacHex(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuffer = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return Array.from(new Uint8Array(sigBuffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Verifies Stripe-Signature header (`t=<unix>,v1=<hex>`) with replay-window protection
 * and constant-time comparison using Web Crypto.
 */
export async function verifyStripeWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  webhookSecret: string,
  nowUnixSeconds = Math.floor(Date.now() / 1000)
): Promise<boolean> {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = signatureHeader.split(',').map((p) => p.trim());
  let timestamp: number | null = null;
  const signatures: string[] = [];

  for (const part of parts) {
    const [k, v] = part.split('=');
    if (k === 't' && v) {
      const parsed = Number.parseInt(v, 10);
      if (Number.isFinite(parsed)) timestamp = parsed;
    } else if (k === 'v1' && v) {
      signatures.push(v);
    }
  }

  if (timestamp === null || !signatures.length) return false;
  if (Math.abs(nowUnixSeconds - timestamp) > STRIPE_WEBHOOK_TOLERANCE_SECONDS) {
    return false;
  }

  const expected = await computeStripeHmacHex(webhookSecret, `${timestamp}.${rawBody}`);
  return signatures.some((sig) => timingSafeEqualHex(sig.toLowerCase(), expected.toLowerCase()));
}

export async function grantAuditRescueEntitlement(
  env: Bindings,
  params: {
    userId: string;
    auditId: string;
    paymentIntentId?: string | null;
    checkoutSessionId?: string | null;
    amountCents?: number | null;
    currency?: string | null;
  }
): Promise<boolean> {
  const audit = await env.AUDITSHOCK_DB.prepare(
    'SELECT id FROM audits WHERE id = ? AND user_id = ?'
  )
    .bind(params.auditId, params.userId)
    .first();
  if (!audit) return false;

  await env.AUDITSHOCK_DB.prepare(
    `INSERT OR IGNORE INTO entitlements
     (id, user_id, audit_id, tier, stripe_payment_intent_id, stripe_checkout_session_id, amount_cents, currency)
     VALUES (?, ?, ?, 'AUDIT_RESCUE', ?, ?, ?, ?)`
  )
    .bind(
      uuidv4(),
      params.userId,
      params.auditId,
      params.paymentIntentId ?? null,
      params.checkoutSessionId ?? null,
      params.amountCents ?? DEFAULT_AUDIT_RESCUE_PRICE_CENTS,
      (params.currency ?? 'usd').toLowerCase()
    )
    .run();

  return true;
}

export async function createAuditRescueCheckoutSession(
  env: Bindings,
  params: {
    userId: string;
    auditId: string;
    auditName: string;
    successUrl: string;
    cancelUrl: string;
  }
): Promise<{ checkoutUrl: string; sessionId: string; amountCents: number }> {
  if (!env.STRIPE_SECRET_KEY) {
    throw new Error('Stripe checkout is not configured on this environment');
  }
  const configuredPrice = Number.parseInt(env.AUDIT_RESCUE_PRICE_CENTS ?? '', 10);
  const amountCents =
    Number.isSafeInteger(configuredPrice) && configuredPrice >= 100
      ? configuredPrice
      : DEFAULT_AUDIT_RESCUE_PRICE_CENTS;

  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('success_url', params.successUrl);
  form.set('cancel_url', params.cancelUrl);
  form.set('client_reference_id', `${params.userId}:${params.auditId}`);
  form.set('metadata[user_id]', params.userId);
  form.set('metadata[audit_id]', params.auditId);
  form.set('metadata[tier]', 'AUDIT_RESCUE');
  form.set('line_items[0][quantity]', '1');
  form.set('line_items[0][price_data][currency]', 'usd');
  form.set('line_items[0][price_data][unit_amount]', String(amountCents));
  form.set('line_items[0][price_data][product_data][name]', `AuditShock Rescue Packet — ${params.auditName}`);
  form.set(
    'line_items[0][price_data][product_data][description]',
    'One-time unlock for unlimited subcontractors, carrier worksheet reconstruction, and indexed Evidence Packet export.'
  );

  const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });

  if (!response.ok) {
    throw new Error(`Stripe checkout creation failed (${response.status})`);
  }

  const data = (await response.json()) as { id?: string; url?: string };
  if (!data.id || !data.url) {
    throw new Error('Stripe returned an incomplete checkout session');
  }
  return { checkoutUrl: data.url, sessionId: data.id, amountCents };
}
