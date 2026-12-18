import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { sqliteDatabase, memoryBucket } from './helpers/sqlite';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api } from '../src/api/index';
import { computeStripeHmacHex } from '../src/billing/stripe';

let directory, db, env, token, otherToken, emailMessage;

async function request(path, body, auth = token, method = 'POST', extraHeaders = {}) {
  return api.request(
    path,
    {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
        ...extraHeaders,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env
  );
}

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'auditshock-s3-'));
  db = sqliteDatabase(join(directory, 'test.sqlite'));
  const bucket = memoryBucket();
  for (const file of readdirSync('migrations').sort()) {
    const sql = readFileSync(`migrations/${file}`, 'utf8').replace(/--[^\n]*/g, '');
    await db.batch(
      sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => db.prepare(s))
    );
  }
  env = {
    AUDITSHOCK_DB: db,
    AUDITSHOCK_DOCS: bucket,
    EMAIL_FROM: 'test@example.org',
    STRIPE_WEBHOOK_SECRET: 'whsec_integration_test',
    EMAIL: {
      async send(message) {
        emailMessage = message;
      },
    },
    AUDIT_WORKFLOW: {
      async create() {
        return {};
      },
    },
  };

  await request('/auth/request-otp', { email: 'owner@example.org' }, null);
  const code = /\d{6}/.exec(emailMessage.text)[0];
  token = (await (await request('/auth/verify-otp', { email: 'owner@example.org', code }, null)).json()).token;

  await request('/auth/request-otp', { email: 'outsider@example.org' }, null);
  const otherCode = /\d{6}/.exec(emailMessage.text)[0];
  otherToken = (
    await (await request('/auth/verify-otp', { email: 'outsider@example.org', code: otherCode }, null)).json()
  ).token;
});

afterAll(() => {
  db?.close?.();
  if (directory) rmSync(directory, { recursive: true, force: true });
});

describe('Sprint 3 API: Jurisdictions, Funnel Telemetry, Rates, Worksheets, Forensics, Stripe & Export', () => {
  it('exposes the 51-jurisdiction US catalog (47 supported + 4 monopolistic abstentions)', async () => {
    const res = await request('/jurisdictions', undefined, null, 'GET');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.total).toBe(51);
    expect(body.supported_count).toBe(47);
    expect(body.jurisdictions.find((j) => j.code === 'NY')?.bureauAcronym).toBe('NYCIRB');
    expect(body.jurisdictions.find((j) => j.code === 'WA')?.supported).toBe(false);
  });

  it('records allowlisted non-PII funnel events and rejects arbitrary or PII-bearing fields', async () => {
    const ok = await request(
      '/funnel/events',
      {
        event_name: 'cta_bill_rescue',
        workflow_mode: 'BILL_RESCUE',
        jurisdiction: 'sc',
        utm_source: 'google_ads',
      },
      null,
      'POST'
    );
    expect(ok.status).toBe(202);
    const stored = await db
      .prepare("SELECT event_name, workflow_mode, jurisdiction, utm_source FROM funnel_events WHERE event_name = 'cta_bill_rescue'")
      .first();
    expect(stored).toEqual({
      event_name: 'cta_bill_rescue',
      workflow_mode: 'BILL_RESCUE',
      jurisdiction: 'SC',
      utm_source: 'google_ads',
    });

    // Reject unknown extra keys (such as email/PII) via strictObject
    const rejected = await request(
      '/funnel/events',
      { event_name: 'landing_view', email: 'do-not-store@example.org' },
      null,
      'POST'
    );
    expect(rejected.status).toBe(400);
  });

  it('reconstructs carrier worksheets, evaluates scenarios, enforces 402 export gate, unlocks via signed Stripe webhook, and blocks IDOR', async () => {
    const createRes = await request('/audits', {
      name: '2025 SC Rescue Case',
      policy_period_start: '2025-01-01',
      policy_period_end: '2025-12-31',
      jurisdiction: 'SC',
      workflow_mode: 'BILL_RESCUE',
    });
    expect(createRes.status).toBe(200);
    const { auditId } = await createRes.json();

    const form = new FormData();
    form.set(
      'file',
      new File(['Vendor,Payment Date,Amount,Class Code\nSmith Roofing LLC,2025-05-15,$10000.00,5551\n'], 'ledger.csv', {
        type: 'text/csv',
      })
    );
    const uploadRes = await api.request(
      `/audits/${auditId}/documents`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form },
      env
    );
    expect(uploadRes.status).toBe(200);
    const { docId } = await uploadRes.json();
    expect((await request(`/audits/${auditId}/imports/commit`, { document_id: docId })).status).toBe(200);

    const results = await (await request(`/audits/${auditId}/results`, undefined, token, 'GET')).json();
    const vendorId = results.vendors[0].id;
    const ownerUserId = results.audit.user_id;

    const ratesRes = await request(
      `/audits/${auditId}/rates`,
      {
        class_rates: [{ class_code: '5551', description: 'Roofing', rate_micros_per_100: 10_000_000 }],
        modifiers: [{ modifier_type: 'EMR', label: 'EMR 1.10', factor_micros: 1_100_000, apply_order: 1 }],
      },
      token,
      'PUT'
    );
    expect(ratesRes.status).toBe(200);

    const wsRes = await request(
      `/audits/${auditId}/worksheet-lines`,
      {
        lines: [
          {
            id: 'line-1',
            vendor_id: vendorId,
            raw_label: 'Smith Roofing LLC',
            class_code: '5551',
            work_start_date: '2025-05-01',
            work_end_date: '2025-05-31',
            billed_exposure_cents: 1_000_000,
            billed_rate_micros_per_100: 12_000_000,
            billed_premium_cents: 120_000,
          },
          {
            id: 'line-2',
            vendor_id: vendorId,
            raw_label: 'Smith Roofing LLC',
            class_code: '5551',
            work_start_date: '2025-05-01',
            work_end_date: '2025-05-31',
            billed_exposure_cents: 1_000_000,
            billed_rate_micros_per_100: 10_000_000,
            billed_premium_cents: 100_000,
          },
        ],
      },
      token,
      'PUT'
    );
    expect(wsRes.status).toBe(200);

    const forensicsRes = await request(`/audits/${auditId}/forensics`, undefined, token, 'GET');
    expect(forensicsRes.status).toBe(200);
    const forensics = await forensicsRes.json();
    expect(forensics.entitlement.tier).toBe('FREE_SCAN');
    expect(forensics.jurisdiction_profile.code).toBe('SC');
    expect(forensics.report.ruleStatus.primaryRuleId).toBe('sc-uninsured-sub-full-payment-v1');
    expect(forensics.report.findings.some((f) => f.category === 'DUPLICATE_CARRIER_CHARGE')).toBe(true);
    expect(forensics.report.findings.some((f) => f.category === 'RATE_MISMATCH')).toBe(true);

    const scenRes = await request(`/audits/${auditId}/scenarios/evaluate`, {
      removed_carrier_line_ids: ['line-2'],
      override_rates_by_class: { '5551': 10_000_000 },
    });
    expect(scenRes.status).toBe(200);
    const scen = await scenRes.json();
    expect(scen.hypothetical).toBe(true);
    expect(scen.carrierPremiumDeltaCents).toBeGreaterThan(0);

    expect((await request(`/audits/${auditId}/export`, undefined, token, 'GET')).status).toBe(402);
    expect((await request(`/audits/${auditId}/documents/${docId}/content`, undefined, token, 'GET')).status).toBe(200);

    expect((await request(`/audits/${auditId}/forensics`, undefined, otherToken, 'GET')).status).toBe(404);
    expect((await request(`/audits/${auditId}/entitlement`, undefined, otherToken, 'GET')).status).toBe(404);
    expect((await request(`/audits/${auditId}/export`, undefined, otherToken, 'GET')).status).toBe(404);
    expect((await request(`/audits/${auditId}/rates`, { class_rates: [], modifiers: [] }, otherToken, 'PUT')).status).toBe(404);
    expect((await request(`/audits/${auditId}/worksheet-lines`, { lines: [] }, otherToken, 'PUT')).status).toBe(404);
    expect((await request(`/audits/${auditId}/scenarios/evaluate`, {}, otherToken, 'POST')).status).toBe(404);

    const webhookBody = JSON.stringify({
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_123',
          payment_intent: 'pi_test_123',
          payment_status: 'paid',
          amount_total: 9900,
          currency: 'usd',
          metadata: { user_id: ownerUserId, audit_id: auditId, tier: 'AUDIT_RESCUE' },
        },
      },
    });
    const badWebhook = await api.request(
      '/webhooks/stripe',
      { method: 'POST', headers: { 'Stripe-Signature': 't=1,v1=deadbeef' }, body: webhookBody },
      env
    );
    expect(badWebhook.status).toBe(400);

    const nowSec = Math.floor(Date.now() / 1000);
    const validSig = await computeStripeHmacHex(env.STRIPE_WEBHOOK_SECRET, `${nowSec}.${webhookBody}`);
    for (let i = 0; i < 2; i++) {
      const okWebhook = await api.request(
        '/webhooks/stripe',
        { method: 'POST', headers: { 'Stripe-Signature': `t=${nowSec},v1=${validSig}` }, body: webhookBody },
        env
      );
      expect(okWebhook.status).toBe(200);
    }

    const entRes = await request(`/audits/${auditId}/entitlement`, undefined, token, 'GET');
    expect((await entRes.json()).tier).toBe('AUDIT_RESCUE');

    const exportRes = await request(`/audits/${auditId}/export`, undefined, token, 'GET');
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get('Content-Type')).toBe('application/zip');
    const zipBytes = new Uint8Array(await exportRes.arrayBuffer());
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
  });
});
