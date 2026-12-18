# Implementation Sprints

Execution is organized into **5 tight sprints (S0–S4)** focused on shipping a real, paid **Audit Rescue** web+mobile product powered **100% by Cloudflare Workers AI**. **No merge to `main` or production deploy without explicit approval and local/live verification.**

---

## Sprint 0: Baseline Teardown, Bug Fixes & Live Clairic/Clef ECWA Benchmark — `[IMPLEMENTED — PENDING LOCAL/LIVE VERIFICATION]`
* **Completed on branch:**
  * Deleted dead `worker/src/matching/vendor-match.ts`, unused Clef packs (`COI_INTERPRETATION`, `DOCUMENTATION_RISK`), unused `saveExtractedFacts()`, and dead schemas.
  * Fixed `SPANS_POLICY_BOUNDARY` misclassification in `worker/src/analysis/audit.ts`.
  * Replaced the global 15-minute `EDITING` lock in `worker/src/api/mutation.ts` with optimistic versioning (`0007_concurrency_and_jurisdiction.sql`, `inputs_version` / `findings_inputs_version`) and non-destructive `findings_stale` flags.
  * Fixed `mobile/lib/screens/dashboard_screen.dart` to show vendor/amount/date labels and structured payment summaries instead of raw SHA-256 IDs and `jsonEncode` dumps.
  * Added `worker/scripts/live-clairic-smoke.ts` for live ECWA page-32 benchmarking.
* **Remaining Gate (Run Locally):** `npm run check`, `flutter test`, and opt-in `AUDITSHOCK_LIVE_AI=1` live Clairic ECWA page-32 benchmark proving **9/9 critical fields**.

---

## Sprint 1: Native Workers AI Extraction Pipeline (`clairic`, `clef-flash`, `clef-2`) & Cost Ledger — `[IMPLEMENTED — PENDING LOCAL/LIVE VERIFICATION]`
* **Completed on branch:**
  * Added `0008_pages_and_ai_ledger.sql` (`document_pages`, `ai_usage_ledger`, multi-page `coverage_records` provenance).
  * Built `worker/src/ai/workers-ai.ts` central runner with retry/backoff, `usage.passes` & cached/input/output token billing, and hard per-audit caps ($1.00 screening / $3.00 rescue).
  * Added `pdf-lib` page inspection/splitting (`worker/src/documents/pdf.ts`) with encrypted-PDF detection and 4 MiB / 100-page safety guards.
  * Built `worker/src/ai/clairic.ts` (1-pass non-text PDF triage on `clairic-flash` + typed COI/policy extraction on `clairic` with per-field `p_null`/`confidence` degradation) and `askClefImage` on `clef-flash`.
  * Added `GET /v1/audits/:id/documents/:docId/pages` and unit tests (`worker/test/clairic.test.ts`).

---

## Sprint 2: Forgiving CSV/XLSX Import, Reversible Aliases & Two-Tier Estimation — `[IMPLEMENTED — PENDING LOCAL VERIFICATION]`
* **Completed on branch:**
  * Added `0009_aliases_and_provenance.sql` (`vendor_aliases`, `payments.work_date_source`, `excluded_reason`, `vendor_class_code`).
  * Built zero-dependency Web-API XLSX parser (`worker/src/parsers/xlsx.ts`) with zip-bomb/entry/cell/row limits and forgiving CSV/XLSX import preview (`worker/src/parsers/ledger.ts`).
  * Built candidate-only alias/vendor matching (`worker/src/matching/aliases.ts`, `clef-flash` -> `clef-2`, never auto-confirmed) + reversible `POST /vendors/merge` & `/vendors/split`.
  * Implemented **Two-Tier Estimation** (`PRELIMINARY_PROXY` vs. `VERIFIED`) + `POST /imports/preview`, `POST /imports/commit`, and `POST /payments/bulk-work-dates`.
  * Added tests (`worker/test/ledger-xlsx.test.ts`, `worker/test/aliases-twotier.test.ts`, updated `api.test.js` & `workflow.test.ts`).

---

## Sprint 3: Carrier Worksheet Reconstruction (`deepseek-v4.1-flash-1214`), SC Rule Engine & Export — `[IMPLEMENTED — PENDING LOCAL & PROFESSIONAL REVIEW]`
* **Completed on branch:**
  * Added `0010_rates_and_worksheets.sql` (`policy_class_rates`, `policy_modifiers`, `carrier_charge_lines`, `entitlements`).
  * Built static versioned SC rule registry (`worker/src/rules/registry/sc.ts`, `index.ts`) with safe abstention (`UNSUPPORTED_RULE_NEEDS_REVIEW`) for unsupported states/dates/draft rules.
  * Upgraded `worker/src/rules/exposure.ts` with `calculateMultiRateWaterfall()` (`BigInt` multi-class manual premium + ordered modifier waterfall + full calculation traces).
  * Built escalation-only DeepSeek V4.1 Flash 1214 carrier worksheet extractor (`worker/src/ai/worksheet.ts`) wired into `audit.ts` for `audit_worksheet` pages with deterministic math validation.
  * Built deterministic forensic discrepancy engine, non-overlap What-If scenario engine, and ranked recovery planner (`worker/src/analysis/forensics.ts`).
  * Built reproducible Evidence Packet exporter (`worker/src/export/zip.ts`, `worker/src/export/packet.ts` -> `00_Audit_Summary.pdf` + `01_Reconciliation_Ledger.csv` + `02_Supporting_Evidence/`).
  * Built zero-dep Web Crypto Stripe Checkout + signed webhook entitlement verification (`worker/src/billing/stripe.ts`), wired `PUT /rates`, `PUT /worksheet-lines`, `GET /forensics`, `POST /scenarios/evaluate`, `GET /entitlement`, `POST /checkout`, `GET /export`, and `POST /webhooks/stripe`.
  * Added tests (`worker/test/forensics-rules.test.ts`, `worker/test/export-billing.test.ts`, `worker/test/api-s3.test.js`).
* **Remaining Gate:** Run `npm run check && npm run test:runtime`, verify live DeepSeek worksheet extraction, and obtain external SC insurance professional sign-off on `sc.ts`.

---

## Sprint 4: Desktop Web Workspace (`pdf.js`), Mobile Companion Cleanup & Paid Pilot — `[IMPLEMENTED — PENDING LOCAL BUILD & PILOT VALIDATION]`
* **Completed on branch:**
  * Built Desktop Web Workspace under `web/` (React 19, TypeScript, Vite, `pdfjs-dist`) featuring:
    * Email OTP auth (`LoginView.tsx`) & onboarding fork (`AuditListView.tsx`: Bill Rescue vs. Audit Prep, SC jurisdiction)
    * Guided CSV/XLSX Import Mapping Preview modal (`ImportWizardModal.tsx`)
    * Split-Pane Evidence Review (`PdfEvidenceViewer.tsx` + `EvidenceSplitPane.tsx`) rendering private PDFs directly via `pdf.js` alongside Clairic confidence/`p_null` field badges
    * Multi-rate schedule & carrier worksheet editor (`RatesWorksheetPanel.tsx`), Non-Overlap What-If Simulator (`ScenarioSimulator.tsx`), reversible alias merge/split, bulk work-date confirmation, Stripe Checkout unlock, and ZIP Evidence Packet export (`AuditWorkspace.tsx`)
  * Updated Flutter companion (`mobile/lib/api/api_client.dart`, `upload_screen.dart`, `dashboard_screen.dart`, tests) for `.xlsx` uploads, bulk work-date support, and clean Two-Tier rendering.
* **Remaining Gate:** Run `cd web && npm install && npm run build`, `cd mobile && flutter analyze && flutter test`, configure `CORS_ORIGIN` / `WEB_APP_ORIGIN` / Stripe secrets in staging, and run 3–5 paid Audit Rescue pilots.

---

## Out-of-Scope Parking Lot (Revisit Only After 5+ Paid Rescues)
* **Prevention SaaS ($39/mo):** Expiring COI alerts, scoped external subcontractor upload links, periodic ledger re-imports.
* **Broker / Agency Tier ($199+/mo):** Multi-client delegated access, portfolio dashboards, QuickBooks/Xero OAuth sync.
* **Multi-State Expansion:** Adding states beyond SC using the Sprint 3 static rule registry pattern.
