# Current Implementation Audit & Redesign Spec

This document audits the actual codebase on `main` (`81700637`) across `worker/` and `mobile/`. Every item is categorized as **Keep**, **Throw Out**, or **Redesign**, grounded in inspected code, October 2026 validation artifacts, and the hard constraint of running **100% on Cloudflare Workers AI**.

---

## 1. Keep (Verified Foundation — Preserve As-Is)

* **`worker/src/parsers/money.ts` & `worker/src/rules/exposure.ts`:** Exact integer-cent parsing and `BigInt` premium calculation with zero floating-point drift. Extend `exposure.ts` for class-code rates and modifiers rather than replacing the math layer.
* **`worker/src/rules/coverage.ts`:** Date validation and adjacent-day range stitching (`06-30` + `07-01` seamlessly merge without hiding a 1-day gap).
* **Auth & Upload Hardening (`worker/src/api/index.ts`, `middleware.ts`, `migrations/0003`–`0004`):** Hashed 6-digit OTPs, 5-attempt lockout, atomic IP & per-email rate limits, magic-byte validation (`PDF`, `PNG`, `JPEG`, `WEBP`, UTF-8 text checks), private R2, `Cache-Control: no-store`, and `X-Content-Type-Options: nosniff`.
* **Deferred Storage Cleanup (`worker/src/storage/cleanup.ts`, `migrations/0006`):** Atomic DB deletion + queued `object_cleanup` retried by the hourly cron (`0 * * * *`).
* **Workflow Run Guard (`worker/src/workflow.ts`, `assertWorkflowCurrent`):** Prevents stale workflow executions from overwriting newer audit states.
* **Workers AI Binding & Direct Execution (`env.AI`, optional zero-log `AI_GATEWAY_ID`):** Keep direct `env.AI.run()` with `collectLog: false, skipCache: true` whenever gateway is enabled.
* **Test Infrastructure (`worker/test/runtime.test.js`, `test/api.test.js`, `test/helpers/sqlite.js`):** Fast SQLite integration suite plus actual local Workerd/Miniflare/D1/R2/Workflow runtime tests.
* **Android Release Config (`com.puphr.auditshock`):** Signed APK/AAB pipeline and secure-storage backup opt-out.

---

## 2. Throw Out (Delete in Sprint 0)

| File / Symbol | Problem Found in Code | Action |
| :--- | :--- | :--- |
| `worker/src/matching/vendor-match.ts` | **100% dead code** (never imported). Contains explicitly rejected auto-accept logic (`similarity >= 0.9 -> MATCHED`, `p_same >= 0.95 -> CLEF_AUTO_ACCEPT`). Even its status string (`MATCHED`) disagrees with `audit.ts` (`CONFIRMED`). | **Delete file.** Replace with candidate-only alias/match suggestion service powered by `@cf/cloudflare/clef-flash` / `@cf/cloudflare/clef-2` in Sprint 2 (always `CANDIDATE`, never auto-confirmed). |
| Unused packs in `worker/src/ai/clef.ts` (`COI_INTERPRETATION`, `DOCUMENTATION_RISK`) | Never called anywhere in `worker/src/`. Only `DOCUMENT_CLASSIFICATION` was invoked, and it ran on flattened `toMarkdown` text instead of native images. | **Prune dead packs and rewrite `clef.ts`** around current Workers AI models: `@cf/cloudflare/clef-flash` ($0.038/M) for image triage and `@cf/cloudflare/clef-2` ($0.24/M) for candidate vendor-match and conflict/review routing. |
| `saveExtractedFacts()` in `worker/src/ai/extraction.ts` | Dead code (only referenced by `ai.test.ts`). `audit.ts` runs its own inline `INSERT OR IGNORE INTO document_facts`. | **Delete duplicate persistence**; centralize DB writes in a storage repository module. |
| `updateVendorSchema` & `confirmMatchSchema` in `worker/src/types/schema.ts` | Dead schemas with no API routes implementing them. | **Replace** with real vendor alias/merge/split & match-review routes in Sprint 2. |
| Global `status = 'EDITING'` 15-minute lock in `worker/src/api/mutation.ts` | Every `POST`/`PATCH`/`DELETE` locks the entire audit to `EDITING` for up to 15 minutes, returns HTTP `409` on concurrent uploads or rapid edits, unconditionally resets `status = 'NEEDS_INPUT'` in `finally`, and **wipes all `findings` on every edit** (even renaming an audit). If a Worker isolate terminates before `finally`, the audit is wedged for 15 minutes. | **Throw out the `EDITING` lease.** Replace with optimistic concurrency (`inputs_version` integer on `audits`) and non-destructive stale-finding flags (`findings_inputs_version < inputs_version`). |
| `worker/src/documents/convert.ts` (`AI.toMarkdown`) + `@cf/meta/llama-3.3-70b-instruct-fp8-fast` as primary COI/form extractor | `toMarkdown` flattens 2D ACORD 25 column/grid layouts. Directly caused the ECWA benchmark failure (6/9 critical fields: swapped `named_insured`/`certificate_holder`, wrong carrier) and forced production to reject real certificates outright (`MIN_READABILITY_PROBABILITY = 0.9` -> 0 extracted facts). | **Demote to benchmark baseline & plain-text fallback.** Replace primary PDF/image extraction with native **`@cf/cloudflare/clairic` / `@cf/cloudflare/clairic-flash`** (`documents[]` + `images[]`), escalating only complex multi-row carrier worksheets to **`@cf/deepseek-ai/deepseek-v4.1-flash-1214`**. |

---

## 3. Redesign (Core Architectural Fixes)

### A. Native Workers AI Multi-Page Extraction (`worker/src/ai/clairic.ts`, `clef.ts`, `deepseek.ts`, `analysis/audit.ts`)
* **Current Flaw 1 — Flattened Markdown + 1 Document = 1 Coverage Record:** `audit.ts` converts PDFs to flat Markdown and hardcodes `coverageId = hash(doc.id + ':coverage')`. Real contractor packets bundle 10–30 COIs into one multi-page PDF, or place a COI on page 10 of a 17-page contract package (e.g., NYC DYCD).
* **Current Flaw 2 — Brittle All-or-Nothing Excerpt Gate:** `extraction.ts` throws and discards the entire extraction if `!markdownContent.includes(record.source_excerpt)`.
* **Redesign (100% Cloudflare Workers AI):**
  1. Use pure-JS **`pdf-lib`** in the Worker to inspect page count and slice multi-page PDFs (or PDFs > 4 MiB / > 32 pages) into individual page PDFs so Clairic's `documents[]` limit (4 MiB per PDF, max 32 rendered pages combined) is never exceeded and multi-COI packets yield **N** separate `coverage_records` keyed by `(document_id, page_number, index)`.
  2. **Single-pass PDF page triage:** Run `@cf/cloudflare/clairic-flash` ($0.10/M input, $0 output) with **non-text fields only** (`enum` for `page_type`, `boolean` for `readable` / `is_placeholder`) so triage executes in **1 pass** (avoiding Clairic's per-`text`-field pass multiplier). For uploaded photos (PNG/JPEG/WebP), run `@cf/cloudflare/clef-flash` ($0.038/M input, $0 output) directly on `images[]`.
  3. **Targeted typed extraction:** Pass *only* classified COI / policy / invoice pages to `@cf/cloudflare/clairic` (27B, $0.24/M input, $0 output) using `documents[]` or `images[]`. Use Clairic's native per-field `p_null` and `confidence` to degrade individual ambiguous fields to `null` + `NEEDS_REVIEW` rather than discarding the entire certificate.
  4. **Complex table escalation:** Escalate multi-line carrier audit worksheets (dynamic tabular rows) to `@cf/deepseek-ai/deepseek-v4.1-flash-1214` (552B MoE multimodal, 1M context, ZDR, $0.30/M input) strictly for JSON line-item extraction, then validate every row deterministically in TypeScript/`BigInt`.

### B. Forgiving Ledger & XLSX Ingestion (`worker/src/parsers/csv.ts`, `analysis/audit.ts`)
* **Current Flaw 1 — Strict Rejection of Real-World Exports:** `parseCsvLedger` rejects the entire file if *any* row uses US date format (`MM/DD/YYYY` — QuickBooks default!), contains a summary `TOTAL` footer row, has leading report-title rows, or has non-standard headers. Ironically, `audit.ts` defines `normalizeDate()` for `MM/DD/YYYY`, but `csv.ts` rejects those dates first via `isValidDate()`.
* **Current Flaw 2 — No XLSX Support:** Most QuickBooks/bookkeeper vendor payment exports are `.xlsx`.
* **Current Flaw 3 — Silent Vendor Merging with No Override:** `processDocument` auto-merges vendors purely on `normalizeName()` with no way to split a false merge or merge aliases (`"Smith Roofing"` vs. `"Smith Roofing & Siding"`).
* **Redesign:**
  1. Add deterministic `.xlsx` + `.csv` parser with a **two-step Import Preview**: auto-detect header row, skip/flag summary/blank rows, parse `YYYY-MM-DD` and `MM/DD/YYYY` unambiguously, show exact row count & total cents, and let the user confirm column mappings before committing.
  2. Persist raw vendor names in `payments.source_vendor_name` and create explicit `vendor_aliases` records so merges/splits are 100% reversible without re-uploading ledgers.

### C. Two-Tier Estimation & Policy Boundary Bug (`worker/src/analysis/audit.ts`)
* **Current Flaw 1 — Unusable First-Run UX:** `analyzeAudit()` sets `needsInput = true` and hides *all* dollar estimates until the user manually enters `work_start_date` and `work_end_date` on **every single payment** (up to 1,000 rows).
* **Current Flaw 2 — Misclassified Boundary Work:** `audit.ts` line 161 labels work crossing a policy boundary (`workStart < start || workEnd > end`) as `WORK_DATE_UNKNOWN`.
* **Current Flaw 3 — Single Flat Rate Per Audit:** `audits.wc_rate_micros_per_100` forces one WC rate across all trades.
* **Redesign:**
  1. **Two-Tier Estimation:** Immediately compute a **Preliminary Screening Estimate** (explicitly flagged `PROXY_PAYMENT_DATE — UNVERIFIED`) on upload so the user sees their exposure map in under 2 minutes, alongside a separate **Verified / Dispute-Ready Total** that includes *only* confirmed work intervals and confirmed coverage. Add bulk work-date confirmation (per-vendor or per-date-range).
  2. Add distinct status `SPANS_POLICY_BOUNDARY` instead of `WORK_DATE_UNKNOWN`.
  3. Move rates to `policy_class_rates` / `policy_modifiers` (keeping `audits.wc_rate_micros_per_100` strictly as an optional screening fallback).

### D. Client Surface & Dashboard UX (`mobile/lib/screens/dashboard_screen.dart` + New Web Workspace)
* **Current Flaws in Flutter Dashboard:**
  * Single unpaginated `ListView` mixing findings, payments, coverages, vendors, and documents.
  * Payment cards display `Payment ${payment['id']}` (a raw SHA-256 hash) without showing vendor name, amount, payment date, or memo.
  * Findings render raw `jsonEncode(details['payments'])` directly to the user.
  * Document inspection forces saving the file to OS storage via `FilePicker.saveFile` — no inline PDF/image viewer.
  * `wrangler.jsonc` has no `CORS_ORIGIN` configured for a web client.
* **Redesign:**
  * **Desktop Web Workspace (Primary Investigation Surface):** Build a focused TypeScript web client (React/Vite or Astro hosted on Cloudflare Pages/Workers Static Assets) with an inline **`pdf.js` split-pane viewer** (rendering directly from the existing `GET /documents/:docId/content` byte stream — no server-side image rendering needed!), interactive CSV/XLSX mapping table, bulk vendor/work-date actions, and dispute-packet export.
  * **Flutter Mobile App (`com.puphr.auditshock`, Focused Companion):** Refocus on camera capture of paper audit notices/COIs, upload queue, status monitoring, and quick single-card COI review. Fix the raw UUID/JSON rendering bugs in Sprint 0.
