import { FALLBACK_US_JURISDICTIONS } from './jurisdictions';

export type FunnelIntent = 'BILL_RESCUE' | 'PREP';

export interface FunnelContext {
  intent: FunnelIntent;
  jurisdiction: string;
  utmSource?: string;
  utmCampaign?: string;
  initialRoute: 'landing' | 'login' | 'app';
}

const VALID_STATE_CODES = new Set(FALLBACK_US_JURISDICTIONS.map((j) => j.code));

// Same-origin `/v1` when served directly by the Cloudflare Worker (Workers Static Assets).
const API_BASE =
  (import.meta.env.VITE_AUDITSHOCK_API_URL as string | undefined)?.replace(/\/+$/, '') || '/v1';

const FUNNEL_STORAGE_KEY = 'auditshock_funnel_context';

function sanitizeUtm(value: string | null): string | undefined {
  if (!value) return undefined;
  const cleaned = value.trim().slice(0, 64);
  return /^[a-zA-Z0-9._-]+$/.test(cleaned) ? cleaned : undefined;
}

export function parseInitialFunnelContext(): FunnelContext {
  const path = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);

  let intent: FunnelIntent = 'BILL_RESCUE';
  if (path === '/prep' || params.get('intent')?.toLowerCase() === 'prep') {
    intent = 'PREP';
  } else if (path === '/rescue' || params.get('intent')?.toLowerCase() === 'bill') {
    intent = 'BILL_RESCUE';
  }

  let jurisdiction = 'SC';
  const stateFromPath = /^\/states\/([a-z]{2})$/.exec(path)?.[1]?.toUpperCase();
  const stateFromQuery = params.get('state')?.trim().toUpperCase();
  if (stateFromPath && VALID_STATE_CODES.has(stateFromPath)) {
    jurisdiction = stateFromPath;
  } else if (stateFromQuery && VALID_STATE_CODES.has(stateFromQuery)) {
    jurisdiction = stateFromQuery;
  }

  let initialRoute: FunnelContext['initialRoute'] = 'landing';
  if (path === '/login' || path === '/start') initialRoute = 'login';
  else if (path === '/app' || params.has('audit')) initialRoute = 'app';

  const utmSource = sanitizeUtm(params.get('utm_source'));
  const utmCampaign = sanitizeUtm(params.get('utm_campaign'));

  const ctx: FunnelContext = {
    intent,
    jurisdiction,
    initialRoute,
    ...(utmSource ? { utmSource } : {}),
    ...(utmCampaign ? { utmCampaign } : {}),
  };

  try {
    window.sessionStorage.setItem(FUNNEL_STORAGE_KEY, JSON.stringify(ctx));
  } catch {
    // Ignore storage errors in private browsing modes.
  }

  return ctx;
}

export function saveFunnelSelection(intent: FunnelIntent, jurisdiction: string): void {
  try {
    const raw = window.sessionStorage.getItem(FUNNEL_STORAGE_KEY);
    const prev = raw ? (JSON.parse(raw) as Partial<FunnelContext>) : {};
    window.sessionStorage.setItem(
      FUNNEL_STORAGE_KEY,
      JSON.stringify({ ...prev, intent, jurisdiction })
    );
  } catch {
    // Ignore storage errors.
  }
}

export type FunnelEventName =
  | 'landing_view'
  | 'calculator_interacted'
  | 'state_checked'
  | 'cta_start_scan'
  | 'cta_bill_rescue'
  | 'otp_screen_opened'
  | 'checkout_clicked';

/**
 * Fires a strictly non-PII conversion event to POST /v1/funnel/events.
 * Never transmits emails, dollar amounts, vendor names, or uploaded file metadata.
 */
export function trackFunnelEvent(
  eventName: FunnelEventName,
  meta: { workflowMode?: FunnelIntent; jurisdiction?: string; utmSource?: string; utmCampaign?: string } = {}
): void {
  let stored: Partial<FunnelContext> = {};
  try {
    const raw = window.sessionStorage.getItem(FUNNEL_STORAGE_KEY);
    if (raw) stored = JSON.parse(raw);
  } catch {
    stored = {};
  }

  const payload: Record<string, string> = { event_name: eventName };
  const mode = meta.workflowMode ?? stored.intent;
  const jur = (meta.jurisdiction ?? stored.jurisdiction)?.toUpperCase();
  const utmSource = meta.utmSource ?? stored.utmSource;
  const utmCampaign = meta.utmCampaign ?? stored.utmCampaign;

  if (mode === 'PREP' || mode === 'BILL_RESCUE') payload.workflow_mode = mode;
  if (jur && VALID_STATE_CODES.has(jur)) payload.jurisdiction = jur;
  if (utmSource) payload.utm_source = utmSource;
  if (utmCampaign) payload.utm_campaign = utmCampaign;

  void fetch(`${API_BASE}/funnel/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {
    // Telemetry is strictly best-effort and never blocks user interaction.
  });
}
