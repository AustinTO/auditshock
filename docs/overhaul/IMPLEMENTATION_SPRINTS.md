# Implementation Sprints

Execution is organized into **5 tight sprints (S0–S4)** focused on shipping a real, paid **Audit Rescue** web+mobile product. No fixed calendar promises; every sprint starts with scoped files and ends with automated tests, diff review, and measured cost/accuracy evidence. **No merge to `main` or production deploy without explicit approval.**

---

## Sprint 0: Baseline Teardown, Bug Fixes & Live Model Verification
**Goal:** Remove dead/broken code before building on top of it, and empirically verify the vision model path on ECWA page 32.
* **Code Teardown:**
  * Delete dead `worker/src/matching/vendor-match.ts`, unused Clef packs, unused `saveExtractedFacts()`, and dead schemas.
  * Fix `SPANS_POLICY_BOUNDARY` misclassification in `worker/src/analysis/audit.ts` (currently mislabeled `WORK_DATE_UNKNOWN`).
  * Replace the global 15-minute `EDITING` lock in `worker/src/api/mutation.ts` with optimistic versioning (`inputs_version` / `findings_inputs_version`) so concurrent uploads/edits stop 409-colliding and findings remain visible with a stale badge.
  * Fix `mobile/lib/screens/dashboard_screen.dart` to stop showing raw payment UUIDs and raw `jsonEncode(details['payments'])`.
* **Live Verification (Staging/Local Scripts Only):**
  * Verify live Cloudflare Workers AI vision model catalog (exact slugs, structured JSON support, pricing, retention) + benchmark 1–2 candidate multimodal models directly on **ECWA page 32** and **NYC DYCD page 10**.
* **Exit Gate:** Existing 62+ backend tests & 16+ Flutter tests green (updated for optimistic concurrency); live benchmark report proving >= 9/9 critical fields on ECWA page 32 (solving the insured/holder/carrier swap).

---

## Sprint 1: Page-Level Multimodal Extraction & Cost Ledger
**Goal:** Replace flattened `toMarkdown` with multi-page visual extraction and real cost tracking.
* Apply migrations `0007` (concurrency/jurisdiction) and `0008` (`document_pages`, `ai_usage_ledger`, multi-COI `coverage_records`).
* Build `worker/src/ai/provider.ts` adapter with retry, deadline, per-audit cost cap, and `ai_usage_ledger` persistence.
* Implement PDF page-splitting / image rendering and per-page classification (`coi`, `wc_policy`, `audit_worksheet`, `invoice`, `other`).
* Implement field-level degradation (unverified field -> `null` + `NEEDS_REVIEW`, never discarding a whole valid certificate over one missing secondary field).
* Add authenticated `GET /v1/audits/:id/documents/:docId/pages/:page/image` endpoint.
* **Exit Gate:** Golden COI Set (12–15 fixtures including multi-COI PDFs, scans, GL-only, and ECWA/DYCD) achieves >= 90% critical field accuracy, 0% hallucinated coverage, and measured cost <= $1.50/case.

---

## Sprint 2: Forgiving CSV/XLSX Import, Reversible Aliases & Two-Tier Estimation
**Goal:** Make onboarding effortless on messy QuickBooks exports and deliver useful exposure numbers in under 2 minutes.
* Apply migration `0009` (`vendor_aliases`, `payments.work_date_source`, `excluded_reason`, `vendor_class_code`).
* Build deterministic CSV + XLSX parser with zip-bomb/cell limits, automatic header/footer detection, `MM/DD/YYYY` + `YYYY-MM-DD` date normalization, and `/imports/preview` -> `/imports/commit` flow.
* Build reversible vendor alias merge/split endpoints and candidate-only vendor matching (normalized name + token/DBA similarity -> `CANDIDATE`, never auto-confirmed).
* Implement **Two-Tier Estimation** in `analyzeAudit()`:
  * Tier 1 (`PRELIMINARY_PROXY`) using payment dates with explicit unverified banners.
  * Tier 2 (`VERIFIED`) using confirmed work dates (with new `POST /payments/bulk-work-dates` endpoint) and confirmed COIs.
* **Exit Gate:** 100% exact cent reconciliation across all 6 messy CSV/XLSX fixtures (including South Gate $89,594 and QuickBooks totals rows); Tier 1 & Tier 2 separation verified by runtime tests.

---

## Sprint 3: Carrier Worksheet Reconstruction & SC Rule Engine
**Goal:** Deliver the core Audit Rescue value — reconstructing carrier bills and finding verifiable discrepancies.
* Apply migration `0010` (`policy_class_rates`, `policy_modifiers`, `carrier_charge_lines`, `entitlements`).
* Build versioned static SC rule registry (`worker/src/rules/registry/sc.ts`) with explicit `APPROVED` status gate and safe abstention for unsupported rules/states.
* Upgrade `rules/exposure.ts` to multi-rate class codes + ordered modifier waterfall (`EMR`, schedule credit, premium discount, flat fees) using exact `BigInt` math.
* Implement carrier worksheet extraction + deterministic discrepancy engine (`BILL_MATH_MISMATCH`, `DUPLICATE_CARRIER_CHARGE`, `RATE_MISMATCH`, `OUT_OF_PERIOD_CHARGE`, `COVERAGE_GAP`, `MISSING_COI`, `SPANS_POLICY_BOUNDARY`) with non-overlapping scenario modeling and ranked recovery planner.
* Implement reproducible Evidence Packet export (`00_Audit_Summary.pdf` + `01_Reconciliation_Ledger.csv` + indexed `02_Supporting_Evidence/`).
* **Exit Gate:** 100% exact reconstruction on all 4–5 synthetic/sample carrier worksheets; 100% finding citation traceability; SC rule review signed off by an insurance professional.

---

## Sprint 4: Desktop Web Workspace, Mobile Companion Cleanup & Paid Pilot
**Goal:** Ship the split-pane Web Workspace, focus the Flutter app on capture/triage, and validate willingness to pay.
* Configure `CORS_ORIGIN` on the Worker and ship the Web Workspace (Cloudflare Pages / Workers Static Assets):
  * Guided CSV/XLSX import preview & column mapper
  * Split-pane PDF page image viewer + side-by-side extraction confirmation
  * Bulk work-date & vendor-alias tools
  * Billed vs. Preliminary vs. Verified dashboard + Ranked Recovery Actions + Evidence Packet export
* Refocus Flutter app (`com.puphr.auditshock`) as a lean capture & review companion (camera scan, upload queue, quick review cards).
* Integrate Stripe one-time checkout ($99 Audit Rescue) with server-authoritative `entitlements` + idempotent webhook verification.
* **Exit Gate:** End-to-end desktop browser + Android physical device usability tests, IDOR/security suite 100% green, and **3–5 paid Audit Rescue pilots** completed with measured contribution margin.

---

## Out-of-Scope Parking Lot (Revisit Only After 5+ Paid Rescues)
* **Prevention SaaS ($39/mo):** Expiring COI alerts, scoped external subcontractor upload links, periodic ledger re-imports.
* **Broker / Agency Tier ($199+/mo):** Multi-client delegated access, portfolio dashboards, QuickBooks/Xero OAuth sync.
* **Multi-State Expansion:** Adding states beyond SC using the Sprint 3 static rule registry pattern.
