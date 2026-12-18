# Intelligence Architecture & D1 Schema Spec (100% Cloudflare Workers AI)

## 1. Architectural Principles

1. **100% Cloudflare Workers AI, Zero External LLM APIs:** Every AI inference call runs natively through `env.AI.run()` on Cloudflare-hosted models with **Zero Data Retention (ZDR)**. No OpenAI, Anthropic, or Gemini API keys or third-party data processors.
2. **Deterministic math, System-1 extraction:** Workers AI models *only* triage pages, extract typed candidate fields with calibrated `p_null`/`confidence` scores, and score candidate vendor/conflict matches. All dollar totals, coverage overlaps, rate multiplications, and discrepancy findings are 100% deterministic TypeScript + `BigInt`.
3. **Preserve the Cloudflare core, zero extra infra:** Workers (Hono API), D1 (SQLite), private R2, Workflows, Workers AI, and Email Service remain the entire stack. No Vectorize, no AI Search, no separate graph DB, and **no server-side PDF rasterizer containers** (Clairic reads PDFs natively via `documents[]`, and the Web Workspace renders PDFs client-side via `pdf.js`).
4. **No speculative multi-agent theater:** Drop the 3-agent adversarial debate loop ("carrier vs. business + adjudicator") and autonomous tool-calling agents.
5. **Non-blocking concurrency:** Replace the 15-minute `status = 'EDITING'` lock with optimistic versioning (`inputs_version`) so parallel uploads and rapid edits never 409-collide or wipe prior findings.

---

## 2. Verified Live Cloudflare Workers AI Model Roster (Dec 2026)

All models below are verified against official Cloudflare Workers AI docs (`developers.cloudflare.com/workers-ai/models/`) with **Cloudflare-hosted = Yes** and **Zero Data Retention = Yes**:

| Role in AuditShock 2.0 | Model ID | Native Media Inputs | Verified Unit Pricing | Why It Fits |
| :--- | :--- | :--- | :--- | :--- |
| **Image Triage & Fast Candidate Scoring** | `@cf/cloudflare/clef-flash` (9B) | Text/JSON + up to **4 images** (PNG/JPEG/WebP, 8 MiB decoded; max 1,024 tok/img) | **$0.038 / 1M input**, **$0 output** | Ultra-cheap, ~39 ms median latency for mobile photo triage (`coi`/`policy`/`worksheet`/`other`, readability, placeholder) and initial vendor-alias scoring. |
| **High-Accuracy Decision & Conflict Routing** | `@cf/cloudflare/clef-2` | Text/JSON + up to **32 images** (16 MiB decoded; max 1,024 tok/img) | **$0.24 / 1M input**, **$0 output** | Cloudflare's most accurate multimodal decision model for ambiguous vendor-alias candidates, multi-image review routing, and evidence conflict scoring. |
| **Single-Pass PDF Page Triage & Fast Typed Extraction** | `@cf/cloudflare/clairic-flash` (9B) | Text + up to **32 PDF pages & images combined** (`documents[]` + `images[]`, 4 MiB/file, 16 MiB body) | **$0.10 / 1M input**, **$0 output** | Reads raw PDFs natively without `toMarkdown`. Using `enum` + `boolean` fields (no `text` fields) executes in **1 single pass** to classify every page of a multi-page PDF. |
| **Primary COI, Policy & Invoice Typed Extraction** | `@cf/cloudflare/clairic` (27B) | Text + up to **32 PDF pages & images combined** (`documents[]` + `images[]`, 4 MiB/file, 16 MiB body) | **$0.24 / 1M input**, **$0 output** | Strongly typed outputs (`text`, `date`, `number`, `boolean`, `enum`, `list`, `object`) with calibrated `p_null` and `confidence` per field, `reference_date` anchoring, and zero hallucinated text generation. Directly fixes the ACORD 25 2D layout failure. |
| **Complex Carrier Worksheet Table Escalation** | `@cf/deepseek-ai/deepseek-v4.1-flash-1214` (552B MoE, 8B/16B active, 1M ctx) | Text + **Vision images**; configurable `reasoning_effort` (`none`/`low`/`high`/`max`) | **$0.30 / 1M input**, **$0.006 / 1M cached**, **$1.20 / 1M output** | Escalation-only for complex multi-row carrier audit worksheets or dense tabular policies where Clairic's flat field schema hits `truncated: true` or misses nested subtotal tables. Respects 20 RPM default limit (50 RPM with prepaid AI Gateway credits). |

---

## 3. Critical Workers AI Engineering Guardrails

### A. Clairic Multi-Pass Billing Optimization (Mandatory)
Per official Cloudflare docs, **Clairic answers each `text` field in its own pass**, and **every pass re-bills the full state and all PDF/image tokens** (`usage.passes` reports pass count). All non-text fields (`boolean`, `date`, `number`, `enum`) share a pass.
* **Rule 1 — Never send unsplit multi-page PDFs with `text` fields:** Use pure-JS `pdf-lib` inside the Worker to split multi-page PDFs (and any PDF > 4 MiB or > 32 pages) into page chunks or single-page PDFs before calling Clairic.
* **Rule 2 — Single-pass page triage:** Run `@cf/cloudflare/clairic-flash` with **only `enum` and `boolean` fields** (`page_type`, `readable`, `is_placeholder`, `has_wc_section`) so page classification always runs in **1 pass** (`$0.10/M`, pennies per 30-page packet).
* **Rule 3 — Minimize `text` fields in COI/Policy schemas:** Only use `type: "text"` for genuinely free-text identity strings (`named_insured`, `certificate_holder`, `wc_insurer_name`, `wc_policy_number`). Keep dates (`type: "date"`), indicators (`type: "boolean"`), limits (`type: "number"`), and document kinds (`type: "enum"`) strictly typed so they share a single pass.
* **Rule 4 — Track `usage.passes`:** Persist `input_tokens`, `output_tokens`, `passes`, and `estimated_cost_micros` in `ai_usage_ledger` on every call.

### B. Clean Media Routing (PDF vs. Image)
* **Clef (`clef-flash` / `clef-2`)** accepts `images[]` (PNG/JPEG/WebP) and structured JSON `state`, **not** raw PDF `documents[]`.
* **Clairic (`clairic-flash` / `clairic`)** accepts both `documents[]` (raw PDFs up to 4 MiB each, encrypted PDFs rejected) and `images[]`.
* Therefore:
  * **Uploaded PDFs** -> `pdf-lib` page inspect/split -> `clairic-flash` (1-pass page triage) -> `clairic` (targeted page extraction on COI/policy/invoice pages) -> optional `deepseek-v4.1-flash-1214` escalation on complex carrier worksheets.
  * **Uploaded Images (camera photos)** -> `clef-flash` (triage/readability/placeholder) -> `clairic` (`images[]` typed extraction).
  * **Vendor-Alias & Conflict Scoring** -> `clef-flash` / `clef-2` on structured JSON `state` (always producing `CANDIDATE` recommendations for human review).

### C. Rate Limits, Budgets & Privacy
* **Workers AI adapter (`worker/src/ai/workers-ai.ts`):** Central wrapper around `env.AI.run()` handling retries/backoff (respecting DeepSeek's 20 RPM / 50 RPM cap), `usage.passes` logging, hard per-audit cost caps ($1.00 screening / $3.00 complex rescue, configurable), and graceful degradation to `NEEDS_REVIEW` if a budget cap or encrypted PDF is hit.
* **Zero-Log Gateway & Tenant-Only Cache:** If `AI_GATEWAY_ID` is configured, keep `collectLog: false` and `skipCache: true` for all customer evidence payloads. Application-level extraction caching in D1 is keyed strictly by `(user_id, document.sha256, page_number, model_id, schema_version)` — never cross-tenant.

---

## 4. Document Intelligence Pipeline

```text
Upload (R2 private, SHA-256 dedupe, magic-byte check)
  │
  ├── .csv / .xlsx ──► Deterministic Parser ──► Preview & Column Mapping ──► payments + vendor_aliases
  │
  └── .pdf / image ──► PDF? ──► pdf-lib page count & <=4 MiB page-slice check (encrypted PDF -> NEEDS_REVIEW)
                          │       └── Stage 1: @cf/cloudflare/clairic-flash (1-pass enum/boolean page triage)
                          │
                       Image? ──► Stage 1: @cf/cloudflare/clef-flash (image triage: type, readable, placeholder)
                          │
                          ├── Stage 2a (COI / Policy / Single Invoice):
                          │     @cf/cloudflare/clairic (27B, documents[] / images[])
                          │     • Typed fields with per-field p_null & confidence
                          │     • Field-level degradation: low confidence / high p_null -> null + NEEDS_REVIEW
                          │
                          ├── Stage 2b (Complex Carrier Audit Worksheet / Multi-Row Table):
                          │     @cf/deepseek-ai/deepseek-v4.1-flash-1214 (structured JSON lines)
                          │     • Validated deterministically against subtotal math in TypeScript/BigInt
                          │
                          └── Stage 3 (Deterministic Linking & Forensic Analysis):
                                • Exact/normalized + @cf/cloudflare/clef-2 candidate vendor matching (never auto-confirmed)
                                • Deterministic Tier 1 (Preliminary Proxy) + Tier 2 (Verified) findings
                                • Publish findings tagged with `inputs_version` & `run_id`
```

---

## 5. Concrete Additive D1 Schema (`0007`–`0010` Migrations)

Preserve existing tables (`users`, `otp_codes`, `sessions`, `audits`, `documents`, `document_facts`, `vendors`, `payments`, `coverage_records`, `vendor_matches`, `findings`, `model_decisions`, `object_cleanup`) and extend additively:

### A. Optimistic Concurrency & Audit Metadata (`0007_concurrency_and_jurisdiction.sql`)
* `ALTER TABLE audits ADD COLUMN inputs_version INTEGER NOT NULL DEFAULT 1;`
* `ALTER TABLE audits ADD COLUMN findings_inputs_version INTEGER NOT NULL DEFAULT 0;`
* `ALTER TABLE audits ADD COLUMN jurisdiction TEXT DEFAULT 'SC';`
* `ALTER TABLE audits ADD COLUMN workflow_mode TEXT DEFAULT 'PREP';` (`'BILL_RESCUE' | 'PREP'`)
* Stop acquiring `mutation_lease_id` / `status = 'EDITING'` / `audit_mutation_checks` (keep columns dormant for safe rollback until verified, drop in a later cleanup migration).
* Every write increments `inputs_version = inputs_version + 1`. Findings remain readable with `is_stale = (findings_inputs_version < inputs_version)`.

### B. Multi-Page Provenance & Workers AI Cost Ledger (`0008_pages_and_ai_ledger.sql`)
* **`document_pages`:** `id`, `document_id`, `audit_id`, `page_number`, `page_type`, `readable_prob REAL`, `placeholder_prob REAL`, `processing_status`, `review_error`, `created_at`. *(No separate R2 raster image required — client `pdf.js` renders original PDF page `page_number` directly.)*
* **`coverage_records` additions:** `source_page_number INTEGER`, `field_confidence_json TEXT`, `extraction_model TEXT`, `extraction_version TEXT`, `is_placeholder INTEGER DEFAULT 0`. (Replace 1:1 `hash(doc.id + ':coverage')` with `hash(doc.id + ':p' + page_number + ':' + idx)`.)
* **`ai_usage_ledger`:** `id`, `audit_id`, `document_id`, `page_number`, `stage`, `model_id`, `passes INTEGER DEFAULT 1`, `input_tokens INTEGER`, `cached_input_tokens INTEGER DEFAULT 0`, `output_tokens INTEGER DEFAULT 0`, `estimated_cost_micros INTEGER`, `elapsed_ms INTEGER`, `created_at`.

### C. Reversible Vendor Aliases & Work-Date Provenance (`0009_aliases_and_provenance.sql`)
* **`vendor_aliases`:** `id`, `audit_id`, `vendor_id`, `raw_name`, `normalized_name`, `source` (`'IMPORT_EXACT' | 'USER_MERGED' | 'USER_SPLIT'`), `created_at`.
* **`payments` additions:** `work_date_source TEXT DEFAULT 'NONE'` (`'NONE' | 'USER_SINGLE' | 'USER_BULK' | 'INVOICE_EXTRACTED'`), `excluded_reason TEXT`, `vendor_class_code TEXT`.

### D. Multi-Rate Policy Schedule, Carrier Worksheets & Entitlements (`0010_rates_and_worksheets.sql`)
* **`policy_class_rates`:** `id`, `audit_id`, `class_code`, `description`, `rate_micros_per_100 INTEGER NOT NULL`, `source_document_id`, `confirmed_by_user INTEGER DEFAULT 0`.
* **`policy_modifiers`:** `id`, `audit_id`, `modifier_type` (`'EMR' | 'SCHEDULE_CREDIT' | 'PREMIUM_DISCOUNT' | 'EXPENSE_CONSTANT' | 'TERRORISM' | 'OTHER'`), `factor_micros INTEGER`, `flat_cents INTEGER`, `apply_order INTEGER`, `confirmed_by_user INTEGER DEFAULT 0`.
* **`carrier_charge_lines`:** `id`, `audit_id`, `source_document_id`, `source_page_number`, `vendor_id`, `raw_label`, `class_code`, `billed_exposure_cents INTEGER`, `billed_rate_micros_per_100 INTEGER`, `billed_premium_cents INTEGER`, `review_status`.
* **`entitlements`:** `id`, `user_id`, `audit_id`, `tier` (`'FREE_SCAN' | 'AUDIT_RESCUE'`), `stripe_payment_intent_id UNIQUE`, `granted_at`.

---

## 6. API & Client Contract Updates

* **Keep `/v1` prefix and existing auth headers (`Authorization: Bearer ashk_...`).**
* Configure `CORS_ORIGIN` (allowed production web origin + localhost dev) in `wrangler.jsonc` / Wrangler secrets.
* Add endpoints:
  * `POST /v1/audits/:id/imports/preview` & `POST /v1/audits/:id/imports/commit` (CSV/XLSX mapping preview + exact cent confirmation)
  * `GET /v1/audits/:id/documents/:docId/pages` (page triage metadata; client `pdf.js` renders the target page straight from existing `/documents/:docId/content`)
  * `POST /v1/audits/:id/vendors/merge` & `/split` (reversible alias management)
  * `POST /v1/audits/:id/payments/bulk-work-dates` (bulk work-interval confirmation)
  * `PUT /v1/audits/:id/rates` & `PUT /v1/audits/:id/worksheet-lines` (class rates, modifiers, carrier bill lines)
  * `GET /v1/audits/:id/export` (reproducible indexed ZIP + summary PDF — gated by `AUDIT_RESCUE` entitlement; raw uploaded originals always remain freely downloadable)
