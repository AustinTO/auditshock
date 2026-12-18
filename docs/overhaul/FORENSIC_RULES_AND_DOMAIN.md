# Forensic Calculation Engine & Domain Rules

## 1. Static US Jurisdiction Rule Registry (No RAG)

* **Coverage:** Supports **47 US private-market jurisdictions** (36 NCCI jurisdictions [35 states + DC] + 11 Independent Rating Bureau states: CA, DE, IN, MA, MI, MN, NJ, NY, NC, PA, WI) via versioned, code-reviewed TypeScript registries (`worker/src/rules/registry/us.ts`, `sc.ts`, `index.ts`).
* **Explicit Monopolistic Abstention:** The **4 monopolistic state-fund states** (`ND` WSI, `OH` BWC, `WA` L&I, `WY` DWS) are explicitly registered with `supported: false` and emit `UNSUPPORTED_RULE_NEEDS_REVIEW` rather than applying invalid private-market per-$100 payroll math (e.g., Washington L&I rates by worker hours, not payroll).
* **No Vectorize or AI Search:** Static rule registries execute deterministically with zero retrieval drift and surface state-specific bureau authorities, class-code systems, and statutory caveats directly in the UI and exported `00_Audit_Summary.pdf`.
* **Key State-Specific Notices Built In:**
  * **New York (`NY` / NYCIRB):** Explicitly flags that ACORD 25 is *not* valid statutory proof of NY WC coverage (requires Form `C-105.2`, `U-26.3`, `SI-12`, or `CE-200` exemption) and uses NYCIRB class codes.
  * **California (`CA` / WCIRB):** Flags WCIRB class codes, AB 5 / ABC test, and Cal. Lab. Code § 2750.5 unlicensed-subcontractor rules.
  * **Texas (`TX` / NCCI Advisory):** Notes voluntary/non-subscriber WC framework and DWC Form-83 / Form-85 written agreements when a TX WC policy is carried.
  * **Florida (`FL` / NCCI):** Flags Fla. Stat. § 440.05 / § 440.10 strict construction officer-exemption rules.
  * **South Carolina (`SC` / NCCI):** Preserves S.C. Code §§ 42-1-400 & 42-1-410 statutory employer citations and rule IDs (`sc-...-v1`).
  * **Other Independent Bureaus (`DE`, `IN`, `MA`, `MI`, `MN`, `NJ`, `NC`, `PA`, `WI`):** Record exact rating bureau authority, URL, and whether state-specific class codes replace NCCI codes.
* **Mandatory Rule Record Fields:**
  * `id`, `jurisdiction`, `effective_from`, `effective_to`, `status` (`'DRAFT' | 'APPROVED' | 'DEPRECATED'`)
  * `authority_source`, `authority_url`, `retrieved_at`, `reviewer`
  * `calculation_mode`, `description`, `limitations_notice`
* **Baseline Domain Guardrails:**
  * A COI alone is documentary evidence only — never an absolute legal guarantee of coverage (policies can cancel mid-term).
  * Never auto-apply sole-proprietor/owner exemptions, statutory-employee exclusions, or class-code reclassifications without explicit user + professional confirmation.
  * Preserve `FULL_VENDOR_PAYMENTS` as the default conservative basis (using the user's actual policy declaration class rates). Conditional labor/material splits remain `DRAFT` hypothetical scenarios requiring itemized invoices.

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

Every finding produced by `buildForensicReport()` has a strict typed structure (`id`, `tier`, `category`, `severity`, `vendor_id`, `evidence_refs`, `rule_id`, `calculation_trace`, `impact_cents`, `effort`, `assumptions`, `next_action`).

### Explicit Policy-Boundary Rule
* `workEnd < policyStart || workStart > policyEnd` -> `OUTSIDE_AUDIT_PERIOD` ($0 exposure; if billed by carrier, emits `OUT_OF_PERIOD_CHARGE`).
* `workStart < policyStart && workEnd >= policyStart` (or crossing `policyEnd`) -> `SPANS_POLICY_BOUNDARY` (requires explicit allocation/invoice split; never auto-prorated silently).

### Non-Overlap Scenario Engine
* Users can toggle hypothetical recovery scenarios without mutating source records.
* Scenario totals are always recomputed from the underlying payment/charge-line ledger — **never** by naively summing individual finding amounts.

---

## 4. Ranked Recovery Planner & Evidence Packet Export

* **Recovery Queue Ranking:** Actions are ranked by `(plausible_incremental_impact_cents DESC, evidence_effort ASC)`; unknown-impact items are grouped cleanly under *"Needs Rate, Work Dates, or State Review to Quantify"*.
* **Dispute-Ready Export Packet (ZIP + Summary PDF):**
  1. `00_Audit_Summary.pdf` — Executive comparison, jurisdiction bureau & state-specific caveats, calculation traces, unresolved items, and limitations disclaimer.
  2. `01_Reconciliation_Ledger.csv` — Row-level payment/work-date/coverage/class-code audit trail.
  3. `02_Supporting_Evidence/` — Original unmodified PDFs/images indexed by filename.
  4. Never auto-emails or submits to a carrier.
