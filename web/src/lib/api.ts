// Same-origin `/v1` when served directly by the Cloudflare Worker (Workers Static Assets).
// Override VITE_AUDITSHOCK_API_URL only if pointing at a remote API origin.
const API_BASE =
  (import.meta.env.VITE_AUDITSHOCK_API_URL as string | undefined)?.replace(/\/+$/, '') || '/v1';

const TOKEN_STORAGE_KEY = 'auditshock_session_token';

export function getStoredToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage restriction errors.
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: any;

  constructor(message: string, status: number, body: any) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function apiFetch<T = any>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    isFormData?: boolean;
    auth?: boolean;
    responseType?: 'json' | 'bytes';
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.auth !== false) {
    const token = getStoredToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
  }
  if (!options.isFormData && options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body:
      options.body === undefined
        ? undefined
        : options.isFormData
          ? (options.body as FormData)
          : JSON.stringify(options.body),
  });

  if (response.status === 401 && options.auth !== false) {
    setStoredToken(null);
  }

  if (!response.ok) {
    let errBody: any = null;
    try {
      errBody = await response.json();
    } catch {
      errBody = { error: `Request failed (${response.status})` };
    }
    throw new ApiError(errBody?.error || `Request failed (${response.status})`, response.status, errBody);
  }

  if (options.responseType === 'bytes') {
    return (await response.arrayBuffer()) as unknown as T;
  }
  return (await response.json()) as T;
}

export interface AuditSummaryRow {
  id: string;
  name: string | null;
  status: string;
  inputs_version?: number;
  findings_inputs_version?: number;
  jurisdiction?: string;
  workflow_mode?: 'PREP' | 'BILL_RESCUE';
  created_at?: string;
}

export const apiClient = {
  listJurisdictions() {
    return apiFetch<{ total: number; supported_count: number; jurisdictions: any[] }>('/jurisdictions', {
      auth: false,
    });
  },
  requestOtp(email: string) {
    return apiFetch<{ success: boolean }>('/auth/request-otp', {
      method: 'POST',
      auth: false,
      body: { email },
    });
  },
  async verifyOtp(email: string, code: string) {
    const res = await apiFetch<{ token: string }>('/auth/verify-otp', {
      method: 'POST',
      auth: false,
      body: { email, code },
    });
    setStoredToken(res.token);
    return res;
  },
  async logout() {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } finally {
      setStoredToken(null);
    }
  },
  listAudits() {
    return apiFetch<{ audits: AuditSummaryRow[] }>('/audits');
  },
  createAudit(payload: {
    name: string;
    policy_period_start?: string;
    policy_period_end?: string;
    jurisdiction?: string;
    workflow_mode?: 'PREP' | 'BILL_RESCUE';
  }) {
    return apiFetch<{ auditId: string; status: string }>('/audits', {
      method: 'POST',
      body: payload,
    });
  },
  updateAudit(auditId: string, payload: Record<string, unknown>) {
    return apiFetch<{ success: boolean }>(`/audits/${auditId}`, {
      method: 'PATCH',
      body: payload,
    });
  },
  deleteAudit(auditId: string) {
    return apiFetch<{ success: boolean; cleanupPending: boolean }>(`/audits/${auditId}`, {
      method: 'DELETE',
    });
  },
  uploadDocument(auditId: string, file: File) {
    const form = new FormData();
    form.set('file', file);
    return apiFetch<{ docId: string; status: string }>(`/audits/${auditId}/documents`, {
      method: 'POST',
      isFormData: true,
      body: form,
    });
  },
  downloadDocumentBytes(auditId: string, docId: string) {
    return apiFetch<ArrayBuffer>(`/audits/${auditId}/documents/${docId}/content`, {
      responseType: 'bytes',
    });
  },
  getDocumentPages(auditId: string, docId: string) {
    return apiFetch<{ pages: any[] }>(`/audits/${auditId}/documents/${docId}/pages`);
  },
  previewImport(auditId: string, payload: { document_id: string; sheet_name?: string; mapping?: Record<string, unknown> }) {
    return apiFetch<any>(`/audits/${auditId}/imports/preview`, {
      method: 'POST',
      body: payload,
    });
  },
  commitImport(auditId: string, payload: { document_id: string; sheet_name?: string; mapping?: Record<string, unknown> }) {
    return apiFetch<any>(`/audits/${auditId}/imports/commit`, {
      method: 'POST',
      body: payload,
    });
  },
  analyzeAudit(auditId: string) {
    return apiFetch<{ status: string }>(`/audits/${auditId}/analyze`, { method: 'POST' });
  },
  getAuditResults(auditId: string) {
    return apiFetch<any>(`/audits/${auditId}/results`);
  },
  getForensics(auditId: string) {
    return apiFetch<any>(`/audits/${auditId}/forensics`);
  },
  confirmCoverage(auditId: string, coverageId: string, payload: Record<string, unknown>) {
    return apiFetch<{ success: boolean }>(`/audits/${auditId}/coverage/${coverageId}/confirm`, {
      method: 'POST',
      body: payload,
    });
  },
  enterDocumentCoverage(auditId: string, docId: string, payload: Record<string, unknown>) {
    return apiFetch<{ success: boolean; coverageId: string }>(`/audits/${auditId}/documents/${docId}/coverage`, {
      method: 'POST',
      body: payload,
    });
  },
  confirmDocument(auditId: string, docId: string) {
    return apiFetch<{ success: boolean }>(`/audits/${auditId}/documents/${docId}/confirm`, {
      method: 'POST',
      body: { confirmed: true },
    });
  },
  updatePayment(auditId: string, paymentId: string, payload: Record<string, unknown>) {
    return apiFetch<{ success: boolean }>(`/audits/${auditId}/payments/${paymentId}`, {
      method: 'PATCH',
      body: payload,
    });
  },
  bulkWorkDates(auditId: string, payload: Record<string, unknown>) {
    return apiFetch<{ success: boolean; updated_count: number }>(`/audits/${auditId}/payments/bulk-work-dates`, {
      method: 'POST',
      body: payload,
    });
  },
  mergeVendors(auditId: string, targetVendorId: string, sourceVendorIds: string[]) {
    return apiFetch<{ success: boolean }>(`/audits/${auditId}/vendors/merge`, {
      method: 'POST',
      body: { target_vendor_id: targetVendorId, source_vendor_ids: sourceVendorIds },
    });
  },
  splitVendorAlias(auditId: string, aliasId: string, canonicalName?: string) {
    return apiFetch<{ success: boolean; new_vendor_id: string }>(`/audits/${auditId}/vendors/split`, {
      method: 'POST',
      body: { alias_id: aliasId, ...(canonicalName ? { canonical_name: canonicalName } : {}) },
    });
  },
  saveRates(auditId: string, payload: { class_rates: any[]; modifiers: any[] }) {
    return apiFetch<{ success: boolean }>(`/audits/${auditId}/rates`, {
      method: 'PUT',
      body: payload,
    });
  },
  saveWorksheetLines(auditId: string, lines: any[]) {
    return apiFetch<{ success: boolean }>(`/audits/${auditId}/worksheet-lines`, {
      method: 'PUT',
      body: { lines },
    });
  },
  evaluateScenario(auditId: string, payload: Record<string, unknown>) {
    return apiFetch<any>(`/audits/${auditId}/scenarios/evaluate`, {
      method: 'POST',
      body: payload,
    });
  },
  startCheckout(auditId: string) {
    const origin = window.location.origin;
    return apiFetch<{ checkoutUrl: string; sessionId: string; amountCents: number }>(
      `/audits/${auditId}/checkout`,
      {
        method: 'POST',
        body: {
          success_url: `${origin}/?audit=${auditId}&checkout=success`,
          cancel_url: `${origin}/?audit=${auditId}&checkout=cancelled`,
        },
      }
    );
  },
  downloadExportPacket(auditId: string) {
    return apiFetch<ArrayBuffer>(`/audits/${auditId}/export`, { responseType: 'bytes' });
  },
};
