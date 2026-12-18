# Product Strategy, UX & Monetization

## 1. Core Positioning & Wedge

**Positioning:** *"Know your workers' comp audit exposure—and what you can actually prove—before you pay the bill."*

**Primary Wedge (Audit Rescue):** Small-to-midsize contractors (5–50 subs) who just received an unexpected workers' compensation premium audit bill ($3,000–$50,000+) or an upcoming carrier audit notice and need to:
1. Reconstruct how the carrier arrived at the bill (or project exposure before submitting records).
2. Identify high-dollar missing/mismatched COIs, duplicate charges, out-of-period work, and classification/rate errors.
3. Prioritize which missing documents to chase first by dollar impact.
4. Export a clean, indexed, evidence-backed response packet for their broker or auditor.

**Hard Guardrails (Never Compromise):**
* Never promise guaranteed premium savings.
* Never claim a COI establishes legal insurance coverage or replaces carrier/underwriter review.
* Never auto-submit disputes to a carrier.
* Never hold a user's uploaded original documents hostage behind a paywall.

---

## 2. Solving the "Time-to-First-Value" Trap (Two-Tier Estimation)

The current MVP blocks *every* dollar estimate until all policy assumptions, all document reviews, and individual work dates on every payment are manually confirmed. In practice, a contractor with 120 subcontractor payments will abandon the app before seeing a single number.

AuditShock 2.0 separates **Screening** from **Defensible Proof** with zero dishonesty:

| Tier | What Powers It | Labeling in UI | Purpose |
| :--- | :--- | :--- | :--- |
| **Tier 1: Preliminary Screening Exposure** | Imported ledger + extracted candidate COIs + payment dates used *strictly as an unverified proxy* + default or class rate | Prominently badged **`PRELIMINARY — UNVERIFIED`** with explicit assumptions banner | Delivers a ranked list of highest-risk vendors and missing COIs within **2–3 minutes** of upload (the "aha" moment and free scan value). |
| **Tier 2: Verified / Dispute-Ready Exposure** | Human-confirmed work intervals (individual or bulk-confirmed) + human-confirmed COIs + confirmed vendor matches + confirmed class rates & modifiers | Badged **`VERIFIED EVIDENCE`** with document/page citations | Powers the paid Audit Rescue calculation trace and the exported broker/auditor evidence packet. |

**Bulk Verification UX (Eliminates Per-Row Tedium):**
* Support vendor-level and date-range bulk work-date assignment (e.g., *"Confirm work performed within 2025 policy period for all 14 payments to Smith Roofing"* or *"Set work dates from invoice dates"*), while flagging any payments near policy start/end boundaries for explicit review.

---

## 3. Client Architecture: Web Workspace + Mobile Companion

Reconciling a 15-page carrier audit worksheet against a QuickBooks Excel export and 25 subcontractor PDFs is fundamentally a **desktop workflow**.

* **Desktop Web Workspace (Primary Product):**
  * **Onboarding fork:** *"I received an audit bill"* vs. *"I'm preparing for an upcoming audit"*.
  * **Guided Import:** Drag-and-drop CSV/XLSX with live column mapping, skipped-footer preview, and exact cent total verification; bulk PDF/image dropzone.
  * **Split-Pane Evidence Review:** Original PDF page image on the left (zoomable, page selector); extracted fields, vendor match selector, and one-click confirm/edit on the right.
  * **Exposure & Discrepancy Dashboard:** Side-by-side *Carrier Billed* vs. *Preliminary Screening* vs. *Verified Exposure*, plus a ranked **"Top Recovery Actions"** list ordered by plausible dollar impact.
  * **Export:** One-click indexed ZIP + summary PDF containing reconciliation tables, calculation traces, unresolved items, and source documents organized by vendor.
* **Flutter Mobile App (`com.puphr.auditshock`, Companion):**
  * Multi-page camera scanner for paper audit notices, physical COIs, and invoices.
  * Audit status tracker and fast approval cards for pending document/alias reviews.
  * Shares the exact `/v1` Worker API and OTP session auth.

---

## 4. Monetization & Validation Gates

* **Free Tier (Audit Scan):** Full upload, exact ledger reconciliation, preliminary exposure summary, and top 3 highest-impact discrepancy flags (up to 3 subcontractors / full screening preview). Users can always download their own original files.
* **First Paid Product — Audit Rescue (One-Time Purchase):** Unlocks unlimited subcontractors, full carrier bill reconstruction, bulk review workflow, scenario modeling, and the indexed broker/auditor Evidence Packet export.
  * Initial price test: **$99 one-time per audit** (A/B test $79 vs. $149 after first 10 conversations).
  * Web-first checkout via Stripe (server-authoritative `entitlements` table with idempotent webhook verification — avoids mobile app-store 15–30% tax on the primary desktop purchase).
* **Deferred Tiers (Out of Scope Until Validated):** Recurring prevention subscription ($39/mo) and Broker multi-client tier ($199+/mo) are frozen until **at least 5 paid Audit Rescues** close with measurable margin and low support burden.

---

## 5. Lean Competitive & Buyer Validation Protocol

Run in parallel with Sprint 0–1 (do not stall engineering behind a 6-month research phase):
1. **Competitor Matrix (5–8 direct comparables):** Compare actual carrier self-audit portals, independent premium-audit consultants, COI compliance trackers (e.g., Billy, TrustLayer, myCOI), and contractor accounting add-ons. Record observed pricing, ingestion formats, retrospective bill reconstruction capability, and customer complaints.
2. **Buyer Interviews (5–10 contractors + 3–5 commercial brokers):** Ask about their last painful audit bill, how much time/money it cost, what documents were hardest to reconcile, and whether they would pay $99–$149 for an audit-ready discrepancy packet. Do not lead with "AI".
3. **Go/No-Go Check:** If 0 of 10 interviewed buyers with a recent audit bill will run a real or de-identified case through the web workspace, stop and pivot the wedge before Sprint 4.
