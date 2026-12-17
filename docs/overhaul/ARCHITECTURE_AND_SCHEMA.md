# Intelligence Architecture & D1 Schema Spec

## 1. Architectural Principles

1. **Deterministic math, probabilistic extraction:** LLMs/vision models *only* classify pages, extract candidate fields with provenance, and suggest column/alias mappings. All dollar totals, coverage overlaps, rate multiplications, and discrepancy findings are 100% deterministic TypeScript + `BigInt`.
2. **Preserve the Cloudflare core:** Workers (Hono API), D1 (SQLite), private R2, Workflows, and Email Service remain the stack. Do not add Vectorize, AI Search, or a separate graph database.
3. **No speculative multi-agent theater:** Drop the 3-agent adversarial debate loop ("carrier vs. business + adjudicator") and autonomous tool-calling agents. A single-pass structured multimodal extractor + deterministic forensic checks is faster, cheaper, auditable, and far less prone to hallucination.
4. **Concrete typed tables over generic graphs:** Drop the 19-table EAV/assertion-relationship ontology. Extend existing D1 tables additively with concrete domain tables and explicit provenance columns.
5. **Non-blocking concurrency:** Replace the 15-minute `status = 'EDITING'` lock with optimistic versioning (`revision` / `inputs_version`) so parallel uploads and rapid edits never 409-collide or wipe prior findings.

---

## 2. Document Intelligence Pipeline (Replacing Flattened `toMarkdown`)

### Why the Old Pipeline Failed
`env.AI.toMarkdown()` linearized ACORD 25 multi-column forms into flat text, destroying the visual association between `NAMED INSURED`, `CERTIFICATE HOLDER`, and `INSURER A/B/C/D/E/F`. Llama 3.3 70B then scored 6/9 on the ECWA COI, forcing production to reject real PDFs.

### AuditShock 2.0 Pipeline
Each uploaded document moves through idempotent, resumable `AuditWorkflow` steps:

```text
Upload (R2 private, SHA-256 dedupe, magic-byte check)
  │
  ├── .csv / .xlsx ──► Deterministic Parser ──► Preview & Column Mapping ──► payments + vendor_aliases
  │
  └── .pdf / image ──► Page Split / Render (page_number 1..N)
                          │
                          ├── Stage 1: Page Triage (fast multimodal / vision model)
                          │     • Classify each page: coi | wc_policy | audit_worksheet | invoice | endorsement | other
                          │     • Detect readability & placeholder/sample watermarks
                          │
                          ├── Stage 2: Typed Extraction (multimodal vision model on page image;
                          │            retain PDF text/AcroForm layer when available as auxiliary signal)
                          │     • Schema matched to page class (COI, Policy, Carrier Worksheet, Invoice)
                          │     • Outputs { value, evidence_text, confidence } per field
                          │     • Field-level degradation: unverified/ambiguous field -> null + NEEDS_REVIEW
                          │       (never discard the whole page because one secondary field failed)
                          │
                          └── Stage 3: Deterministic Candidate Linking & Analysis
                                • Suggest vendor matches (exact, normalized, token/DBA, address) -> CANDIDATE
                                • Run deterministic forensic checks (Tier 1 Preliminary + Tier 2 Verified)
                                • Publish findings tagged with `inputs_version` & `run_id`
```

### Model Provider Adapter & Cost Controls
* **Provider-independent adapter (`worker/src/ai/provider.ts`):** Abstracts model invocation so we can benchmark Workers AI vision models against external frontier vision models (e.g., Gemini Flash / Claude / GPT vision via explicit privacy-vetted zero-retention APIs) on the exact same frozen corpus.
* **Verify live contracts first (Sprint 0):** Do *not* hardcode unverified model slugs from prior discussions (`Clairic`, `Clef 2`, `DeepSeek V4.1`, `EmbeddingGemma 2`). Verify exact live Workers AI catalog IDs, vision support, structured output support, pricing, and data-retention terms in staging before writing Sprint 1 adapters.
* **Per-audit cost ledger & hard cap:** Persist token/neuron usage and estimated USD micro-cents per stage in `ai_usage_ledger`. Enforce hard caps ($1.50 screening / $4.00 complex rescue, configurable) that gracefully degrade remaining pages to `NEEDS_REVIEW` rather than burning runaway spend.
* **Zero-log gateway rule:** If `AI_GATEWAY_ID` is configured, keep `collectLog: false` and `skipCache: true` for all sensitive customer documents. Cache extracted outputs *only* within the same tenant (`user_id` + `document.sha256` + `extractor_version`).

---

## 3. Concrete Additive D1 Schema (`0007+` Migrations)

Preserve existing tables (`users`, `otp_codes`, `sessions`, `audits`, `documents`, `document_facts`, `vendors`, `payments`, `coverage_records`, `vendor_matches`, `findings`, `model_decisions`, `object_cleanup`) and extend additively:

### A. Optimistic Concurrency & Multi-Tier Audit Metadata (`0007_concurrency_and_jurisdiction.sql`)
* `ALTER TABLE audits ADD COLUMN inputs_version INTEGER NOT NULL DEFAULT 1;`
* `ALTER TABLE audits ADD COLUMN findings_inputs_version INTEGER NOT NULL DEFAULT 0;`
* `ALTER TABLE audits ADD COLUMN jurisdiction TEXT DEFAULT 'SC';`
* `ALTER TABLE audits ADD COLUMN workflow_mode TEXT DEFAULT 'PREP';` (`'BILL_RESCUE' | 'PREP'`)
* Drop reliance on `mutation_lease_id` / `mutation_expires_at` / `audit_mutation_checks` (keep columns dormant for backward-safe rollback until verified, then remove in cleanup migration).
* Every write increments `inputs_version = inputs_version + 1`. Findings stay readable with `is_stale = (findings_inputs_version < inputs_version)`.

### B. Multi-Page Provenance & Usage Tracking (`0008_pages_and_ai_ledger.sql`)
* **`document_pages`:** `id`, `document_id`, `audit_id`, `page_number`, `image_object_key`, `page_type`, `processing_status`, `review_error`, `created_at`.
* **`coverage_records` additions:** `source_page_number INTEGER`, `source_excerpt_json TEXT`, `extraction_version TEXT`, `is_placeholder INTEGER DEFAULT 0`. (Remove the 1:1 `hash(doc.id + ':coverage')` assumption; key by `doc_id:page_number:index`.)
* **`ai_usage_ledger`:** `id`, `audit_id`, `document_id`, `stage`, `provider`, `model`, `input_tokens`, `output_tokens`, `estimated_cost_micros`, `elapsed_ms`, `created_at`.

### C. Reversible Vendor Aliases & Work-Date Provenance (`0009_aliases_and_provenance.sql`)
* **`vendor_aliases`:** `id`, `audit_id`, `vendor_id`, `raw_name`, `normalized_name`, `source` (`'IMPORT_EXACT' | 'USER_MERGED' | 'USER_SPLIT'`), `created_at`.
* **`payments` additions:** `work_date_source TEXT DEFAULT 'NONE'` (`'NONE' | 'USER_SINGLE' | 'USER_BULK' | 'INVOICE_EXTRACTED'`), `excluded_reason TEXT`, `vendor_class_code TEXT`.

### D. Multi-Rate Policy Schedule & Carrier Worksheet Reconstruction (`0010_rates_and_worksheets.sql`)
* **`policy_class_rates`:** `id`, `audit_id`, `class_code`, `description`, `rate_micros_per_100 INTEGER NOT NULL`, `source_document_id`, `confirmed_by_user INTEGER DEFAULT 0`.
* **`policy_modifiers`:** `id`, `audit_id`, `modifier_type` (`'EMR' | 'SCHEDULE_CREDIT' | 'PREMIUM_DISCOUNT' | 'EXPENSE_CONSTANT' | 'TERRORISM' | 'OTHER'`), `factor_micros INTEGER`, `flat_cents INTEGER`, `apply_order INTEGER`, `confirmed_by_user INTEGER DEFAULT 0`.
* **`carrier_charge_lines`:** `id`, `audit_id`, `source_document_id`, `source_page_number`, `vendor_id`, `raw_label`, `class_code`, `billed_exposure_cents INTEGER`, `billed_rate_micros_per_100 INTEGER`, `billed_premium_cents INTEGER`, `review_status`.
* **`entitlements`:** `id`, `user_id`, `audit_id`, `tier` (`'FREE_SCAN' | 'AUDIT_RESCUE'`), `stripe_payment_intent_id UNIQUE`, `granted_at`.

---

## 4. API & Client Contract Updates

* **Keep `/v1` prefix and existing auth headers (`Authorization: Bearer ashk_...`).**
* Configure `CORS_ORIGIN` (comma-separated allowed origins for production web app + localhost dev) in `wrangler.jsonc` / Wrangler secrets.
* Add endpoints:
  * `POST /v1/audits/:id/imports/preview` & `POST /v1/audits/:id/imports/commit` (CSV/XLSX mapping preview + exact cent confirmation)
  * `GET /v1/audits/:id/documents/:docId/pages/:page/image` (authenticated inline page image for the split-pane viewer)
  * `POST /v1/audits/:id/vendors/merge` & `/split` (reversible alias management)
  * `POST /v1/audits/:id/payments/bulk-work-dates` (bulk work-interval confirmation)
  * `PUT /v1/audits/:id/rates` & `PUT /v1/audits/:id/worksheet-lines` (class rates, modifiers, carrier bill lines)
  * `GET /v1/audits/:id/export` (reproducible indexed ZIP + summary PDF — gated by `AUDIT_RESCUE` entitlement; raw uploaded originals always remain freely downloadable)
