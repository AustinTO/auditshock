# Evaluation Benchmarks, Lean Data Plan & Security

## 1. Replacing the Paralyzing 400-Doc P0 Gate with a Lean Golden Set

The initial data acquisition plan required 400+ curated, double-labeled documents (30 carrier worksheets, 100 COIs, 100 invoices, 100 adversarial cases, 20 linked real audits) before expanding scope. That blocks shipping indefinitely.

Instead, AuditShock 2.0 uses a **two-stage evaluation strategy**:

### Stage A: Lean Golden Set (Required to Exit Sprint 1–3)
| Corpus Slice | Target Size | Source | What It Tests |
| :--- | :---: | :--- | :--- |
| **Public & Synthetic COIs** | **12–15 PDFs/images** | ECWA page 32 (existing), NYC DYCD page 10 (existing), public municipal contract appendices, synthetic AcroForm ACORD 25s, plus 3 rotated/low-DPI phone photos and 2 multi-COI bundled PDFs | Layout fidelity (`named_insured` vs. `certificate_holder`, `INSR LTR` -> carrier mapping), multi-page splitting, placeholder rejection, scan degradation. |
| **Messy Accounting Ledgers** | **6 files (CSV + XLSX)** | South Gate checks ($89,594 exact), synthetic ledger ($8,200 exact), QuickBooks Online `.xlsx` export with title + `TOTAL` footer rows, US `MM/DD/YYYY` dates, negative refund rows, alias variations | Zero dropped rows, exact integer cents, header auto-detection, footer exclusion, reversible vendor aliases. |
| **Carrier Audit Worksheets** | **4–5 fixtures** | Public sample audit worksheets + synthetic SC multi-class worksheets with known EMR/schedule credit/expense constant math | Exact bill reconstruction, duplicate charge detection, rate mismatch detection, out-of-period charge detection. |
| **Adversarial & Negative Cases** | **10 fixtures** | Prompt-injection text embedded in PDFs, expired COIs, non-WC GL-only certificates, mismatched file magic bytes, malformed XLSX zip bombs, boundary-spanning work dates | Zero hallucinated coverage, zero prompt-injection hijack, safe abstention (`NEEDS_REVIEW`). |

### Stage B: Pilot Flywheel (Sprint 4+)
* Collect **3–5 real consented, de-identified contractor audit cases** through the first broker/contractor pilots.
* Lock half of pilot-derived cases as a **frozen holdout set** to validate extraction and rule upgrades without data leakage.
* **Provenance Hygiene:** Never commit copyrighted third-party PDFs or customer PII to Git. Keep private eval artifacts in restricted encrypted storage; commit only hashes, manifests, and de-identified/synthetic fixtures.

---

## 2. Hard Release Gates

| Metric | Gate | Notes |
| :--- | :--- | :--- |
| **Deterministic Ledger & Math Reconciliation** | **100% exact cents** | Zero cent variance and zero dropped rows across all CSV/XLSX and worksheet fixtures. |
| **ECWA Page-32 Regression** | **9/9 critical fields** (or explicit `NEEDS_REVIEW` on unreadable scan — **0 wrong auto-facts**) | Directly proves the new vision/page extractor fixes the `toMarkdown` insured/holder/carrier swap. |
| **COI Critical-Field Extraction (Golden Set)** | **>= 90% exact match** on legible COIs, **0% hallucinated coverage** on GL-only / placeholder docs | Measure across 3 repeated runs to surface variance. Report `N` honestly. |
| **Citation Traceability** | **100%** of material findings link to document ID + page/row + rule ID + calculation trace | Zero unsupported claims. |
| **Tenant Isolation & Security Tests** | **100% pass** in Workerd/Miniflare runtime | Cross-tenant IDOR tests on every new endpoint (pages, aliases, worksheets, exports). |
| **Latency & Cost** | **< 2 min** upload-to-preliminary-findings on a 10-doc / 100-row audit; **<= $1.50** AI cost | Measured via `ai_usage_ledger`, not estimated. |

---

## 3. Security & Privacy Threat Model

| Threat | Concrete Control |
| :--- | :--- |
| **Prompt Injection Inside Uploaded PDFs/Invoices** | All document bytes/text are strictly untrusted data. Models have **zero tool-calling permissions** and output schema-validated JSON only; no model output can execute rules, alter money math, or trigger webhooks/emails. |
| **Malicious Uploads (XLSX Zip Bombs, Spoofed PDFs, Oversized Files)** | Keep magic-byte verification, add ZIP/XLSX entry-count & uncompressed-size caps (e.g., max 25 MB decompressed, max 50k cells) and strict parser timeouts before DB writes. |
| **Cross-Tenant Data Leak (IDOR)** | Every D1 query (`audits`, `documents`, `document_pages`, `payments`, `coverage_records`, `vendor_aliases`, `carrier_charge_lines`, `findings`, `exports`) enforces `WHERE audit_id = ?` after verifying `audits.user_id = c.get('userId')`. |
| **Sensitive Document Retention by AI Providers** | Audit provider data-usage/zero-retention contracts before sending live customer files. Keep Cloudflare AI Gateway logging/caching disabled (`collectLog: false, skipCache: true`) on sensitive payloads. Never log PII, FEINs, or raw excerpts to Worker console logs or analytics. |
| **Payment / Entitlement Spoofing** | Entitlements (`AUDIT_RESCUE`) are strictly server-authoritative, verified via signed Stripe webhook with replay protection and idempotent `stripe_payment_intent_id` uniqueness. |
| **User Deletion & Data Portability** | `DELETE /v1/audits/:id` atomically deletes D1 rows and queues all R2 original + page-image + export keys into `object_cleanup`. Users can always export/download their own uploaded files regardless of payment tier. |
