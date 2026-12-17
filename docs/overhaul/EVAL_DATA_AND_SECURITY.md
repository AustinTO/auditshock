# Evaluation Benchmarks, Lean Data Plan & Security

## 1. Replacing the Paralyzing 400-Doc P0 Gate with a Lean Golden Set

The initial data acquisition plan required 400+ curated, double-labeled documents (30 carrier worksheets, 100 COIs, 100 invoices, 100 adversarial cases, 20 linked real audits) before expanding scope. That blocks shipping indefinitely.

Instead, AuditShock 2.0 uses a **two-stage evaluation strategy**:

### Stage A: Lean Golden Set (Required to Exit Sprint 1–3)
| Corpus Slice | Target Size | Source | What It Tests |
| :--- | :---: | :--- | :--- |
| **Public & Synthetic COIs** | **12–15 PDFs/images** | ECWA page 32 (existing), NYC DYCD page 10 (existing), public municipal contract appendices, synthetic ACORD 25s, plus 3 rotated/low-DPI phone photos and 2 multi-COI bundled PDFs | Native Clairic PDF/image layout fidelity (`named_insured` vs. `certificate_holder`, `INSR LTR` -> carrier mapping), `pdf-lib` multi-page splitting, placeholder rejection, scan degradation, and `usage.passes` cost efficiency. |
| **Messy Accounting Ledgers** | **6 files (CSV + XLSX)** | South Gate checks ($89,594 exact), synthetic ledger ($8,200 exact), QuickBooks Online `.xlsx` export with title + `TOTAL` footer rows, US `MM/DD/YYYY` dates, negative refund rows, alias variations | Zero dropped rows, exact integer cents, header auto-detection, footer exclusion, reversible vendor aliases. |
| **Carrier Audit Worksheets** | **4–5 fixtures** | Public sample audit worksheets + synthetic SC multi-class worksheets with known EMR/schedule credit/expense constant math | DeepSeek V4.1 Flash 1214 table extraction + exact deterministic bill reconstruction, duplicate charge detection, rate mismatch detection, out-of-period charge detection. |
| **Adversarial & Negative Cases** | **10 fixtures** | Prompt-injection text embedded in PDFs, encrypted PDFs, expired COIs, non-WC GL-only certificates, mismatched file magic bytes, malformed XLSX zip bombs, boundary-spanning work dates | Zero hallucinated coverage, zero prompt-injection hijack, safe abstention (`NEEDS_REVIEW`), clean handling of Clairic encrypted-PDF rejection. |

### Stage B: Pilot Flywheel (Sprint 4+)
* Collect **3–5 real consented, de-identified contractor audit cases** through the first broker/contractor pilots.
* Lock half of pilot-derived cases as a **frozen holdout set** to validate model/prompt/rule upgrades without data leakage.
* **Provenance Hygiene:** Never commit copyrighted third-party PDFs or customer PII to Git. Keep private eval artifacts in restricted encrypted storage; commit only hashes, manifests, and de-identified/synthetic fixtures.

---

## 2. Hard Release Gates

| Metric | Gate | Notes |
| :--- | :--- | :--- |
| **Deterministic Ledger & Math Reconciliation** | **100% exact cents** | Zero cent variance and zero dropped rows across all CSV/XLSX and worksheet fixtures. |
| **ECWA Page-32 Regression (Clairic vs. old Llama/Markdown)** | **9/9 critical fields** on `@cf/cloudflare/clairic` (or explicit `NEEDS_REVIEW` on unreadable scans — **0 wrong auto-facts**) | Directly proves native Clairic `documents[]` fixes the `toMarkdown` insured/holder/carrier swap. |
| **COI Critical-Field Extraction (Golden Set)** | **>= 90% exact match** on legible COIs, **0% hallucinated coverage** on GL-only / placeholder docs | Measure across 3 repeated runs to verify consistency and calibrate `p_null`/`confidence` thresholds. Report `N` honestly. |
| **Citation Traceability** | **100%** of material findings link to document ID + page/row + rule ID + calculation trace | Zero unsupported claims. |
| **Tenant Isolation & Security Tests** | **100% pass** in Workerd/Miniflare runtime | Cross-tenant IDOR tests on every new endpoint (pages, aliases, worksheets, exports). |
| **Latency & Workers AI Cost** | **< 2 min** upload-to-preliminary-findings on a 10-doc / 100-row audit; **<= $0.50** typical screening / **<= $1.00** cap (and **<= $3.00** complex rescue cap) | Measured via `ai_usage_ledger` (including Clairic `usage.passes`), not estimated. |

---

## 3. Security & Privacy Threat Model (Cloudflare-Native ZDR)

| Threat | Concrete Control |
| :--- | :--- |
| **Third-Party AI Data Retention / Training** | **100% Cloudflare Workers AI (`env.AI.run()`).** Every selected model (`clairic`, `clairic-flash`, `clef-2`, `clef-flash`, `deepseek-v4.1-flash-1214`) is Cloudflare-hosted with **Zero Data Retention = Yes**. No external LLM API vendors receive customer evidence. |
| **AI Gateway Logging / Cache Leakage** | When `AI_GATEWAY_ID` is configured, enforce `collectLog: false` and `skipCache: true` on all evidence calls. Never log PII, FEINs, or raw excerpts to Worker console logs or analytics. |
| **Prompt Injection Inside Uploaded PDFs/Invoices** | All document bytes/text are strictly untrusted data. Clairic/Clef are System-1 non-generative/typed models; DeepSeek V4.1 Flash runs with **zero tool-calling permissions** and JSON schema validation only. No model output can execute rules, alter money math, or trigger webhooks/emails. |
| **Malicious Uploads (XLSX Zip Bombs, Spoofed PDFs, Encrypted PDFs)** | Keep magic-byte verification, add ZIP/XLSX entry-count & uncompressed-size caps (e.g., max 25 MB decompressed, max 50k cells), cap `pdf-lib` page-split work at 100 pages/doc, and route encrypted PDFs cleanly to `NEEDS_REVIEW` before calling Clairic. |
| **Cross-Tenant Data Leak (IDOR)** | Every D1 query (`audits`, `documents`, `document_pages`, `payments`, `coverage_records`, `vendor_aliases`, `carrier_charge_lines`, `findings`, `ai_usage_ledger`) enforces `WHERE audit_id = ?` after verifying `audits.user_id = c.get('userId')`. |
| **Payment / Entitlement Spoofing** | Entitlements (`AUDIT_RESCUE`) are strictly server-authoritative, verified via signed Stripe webhook with replay protection and idempotent `stripe_payment_intent_id` uniqueness. |
| **User Deletion & Data Portability** | `DELETE /v1/audits/:id` atomically deletes D1 rows and queues all R2 object keys into `object_cleanup`. Users can always export/download their own uploaded files regardless of payment tier. |
