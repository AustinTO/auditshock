# Forensic Calculation Engine & Domain Rules

## 1. Single-Jurisdiction Static Rule Registry (No RAG)

* **Start with South Carolina (`SC`) only.** Do not make nationwide claims.
* **No Vectorize or AI Search:** A single state's workers' compensation subcontractor audit rules fit cleanly in a versioned, code-reviewed TypeScript/JSON registry (`worker/src/rules/registry/sc.ts`). Every rule executes deterministically with zero retrieval drift.
* **Mandatory Rule Record Fields:**
  * `id`, `jurisdiction` (`'SC'`), `effective_from`, `effective_to`, `status` (`'DRAFT' | 'APPROVED' | 'DEPRECATED'`)
  * `authority_source` (statute / SCWCC / NCCI / carrier manual reference + URL + retrieval date)
  * `reviewer` (qualified insurance professional sign-off before `'APPROVED'`)
  * `applicability_predicate` & deterministic `calculation_mode`
  * `limitations_notice` (displayed in UI and export packet)
* **Safe Abstention:** If a jurisdiction, policy effective date, or exposure basis has no `'APPROVED'` rule record, the engine emits `UNSUPPORTED_RULE_NEEDS_REVIEW` rather than guessing.
* **Baseline Domain Guardrails (South Carolina & General WC):**
  * A COI alone is documentary evidence only — never an absolute legal guarantee of coverage (policies can cancel mid-term).
  * Never auto-apply sole-proprietor/owner exemptions, statutory-employee exclusions, or class-code reclassifications without explicit user + professional confirmation.
  * Preserve `FULL_VENDOR_PAYMENTS` as the default conservative basis. Conditional labor/material splits (e.g., documented itemized invoices separating materials from labor) are modeled strictly as **conditional scenarios** requiring verified invoices and an approved rule record.

---

## 2. Deterministic Arithmetic & Carrier Bill Reconstruction

All financial math uses **integer cents (`BigInt`)** and **micro-units (`1_000_000` = `1.00`)** with documented half-up rounding. No LLM may calculate or modify a dollar figure.

### Multi-Rate Exposure Formula
For each vendor/charge line $i$ with confirmed class code rate $r_i$ (micros per $100) and uncovered exposure $E_i$ (cents):
$$\text{ManualPremiumCents}_i = \text{round}\left(\frac{E_i \times r_i}{100 \times 10^6}\right)$$

### Policy Modifier Waterfall (When Carrier Worksheet / Policy Modifiers Are Supplied)
Applied strictly in policy-specified order (each step recorded in the finding's `calculation_trace`):
1. Manual Premium (sum of class-code lines)
2. Experience Modification Rate (`EMR`, e.g., `1.12` -> `1_120_000` micros)
3. Schedule Rating Credit/Debit
4. Premium Discount
5. Flat fees / Expense Constant / Terrorism charge (flat cents)

If modifiers are unknown, the engine reports **Manual Premium Impact Only (Pre-Modifiers)** and explicitly marks modifier impact as `UNKNOWN`.

---

## 3. Finding Taxonomy & Non-Overlap Accounting

Every finding produced by `analyzeAudit()` has a strict typed structure:
```json
{
  "id": "deterministic-hash",
  "tier": "PRELIMINARY_PROXY | VERIFIED",
  "category": "MISSING_COI | COVERAGE_GAP | SPANS_POLICY_BOUNDARY | BILL_MATH_MISMATCH | DUPLICATE_CARRIER_CHARGE | RATE_MISMATCH | OUT_OF_PERIOD_CHARGE | UNCONFIRMED_WORK_DATES | AMBIGUOUS_VENDOR_ALIAS",
  "severity": "HIGH | MEDIUM | INFO",
  "vendor_id": "uuid",
  "evidence_refs": [{ "document_id": "...", "page": 1, "excerpt": "..." }],
  "rule_id": "sc-uninsured-sub-full-payment-v1",
  "calculation_trace": { "exposure_cents": 1500000, "rate_micros": 8500000, "manual_premium_cents": 127500 },
  "impact_cents": 127500,
  "assumptions": ["FULL_VENDOR_PAYMENTS", "PRE_MODIFIER_MANUAL_RATE"],
  "next_action": "Request COI covering 2025-06-01 to 2025-06-30 from Smith Roofing LLC"
}
```

### Explicit Policy-Boundary Fix
* **Old Bug:** `audit.ts` marked work spanning `policy_period_start` or `policy_period_end` as `WORK_DATE_UNKNOWN`.
* **Fixed Rule:**
  * `workEnd < policyStart || workStart > policyEnd` -> `OUTSIDE_AUDIT_PERIOD` ($0 exposure; if billed by carrier, emits `OUT_OF_PERIOD_CHARGE` discrepancy).
  * `workStart < policyStart && workEnd >= policyStart` (or crossing `policyEnd`) -> `SPANS_POLICY_BOUNDARY` (requires explicit allocation/invoice split; never auto-prorated silently).

### Non-Overlap Scenario Engine
* Users can toggle hypothetical recovery scenarios (e.g., *"If Smith Roofing supplies a valid COI for June 2025"* or *"If Carrier removes duplicate line #4"*) without mutating source records.
* Because findings can overlap (e.g., a vendor has both a missing COI *and* a duplicate carrier charge), scenario totals are always recomputed from the underlying payment/charge-line ledger — **never** by naively summing individual finding amounts.

---

## 4. Ranked Recovery Planner & Evidence Packet Export

* **Recovery Queue Ranking:** Actions are ranked by `(plausible_incremental_impact_cents DESC, evidence_effort ASC)` — chasing one $18,000 missing COI always ranks above fixing twelve $150 misc payments. Unknown-impact items are grouped cleanly under *"Needs Rate/Date to Quantify"*.
* **Dispute-Ready Export Packet (ZIP + Summary PDF):**
  1. `00_Audit_Summary.pdf` — Executive comparison (Carrier Billed vs. Reconstructed vs. Verified Discrepancies), explicit assumptions & limitations disclaimer, calculation traces, and list of unresolved items.
  2. `01_Reconciliation_Ledger.csv` — Row-level payment/work-date/coverage/class-code audit trail.
  3. `02_Supporting_Evidence/` — Original unmodified PDFs/images indexed by vendor name and referenced by filename + page number in the summary PDF.
  4. Never auto-emails or submits to a carrier; designed for the contractor or their broker to review and send.
