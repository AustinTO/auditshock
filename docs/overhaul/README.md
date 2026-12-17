# AuditShock 2.0 Overhaul Plan

**Status:** Revised planning baseline on `plan/auditshock-2-intelligence-overhaul` (no production changes or merges until approved).

This directory is the single source of truth for the AuditShock 2.0 overhaul. It replaces the initial 16 fragmented single-paragraph drafts (which contained unresolved contradictions between the 23:03 and 23:12 commits) with eight concrete, code-grounded specifications.

---

## Executive Verdict: Keep, Redesign, Cut

| Decision | Scope | Why |
| :--- | :--- | :--- |
| **KEEP** | `worker/src/parsers/money.ts`, `rules/exposure.ts` (`BigInt` cents), `rules/coverage.ts` (adjacent policy stitching), OTP/session auth + rate limiting, private R2 + `object_cleanup` cron, `AuditWorkflow` `runId` superseding guard, Miniflare/Workerd runtime test suite | Empirically verified, high-hygiene foundation. Do not rewrite working security or exact arithmetic. |
| **THROW OUT** | `worker/src/matching/vendor-match.ts` (dead code with rejected `CLEF_AUTO_ACCEPT`), unused Clef packs (`COI_INTERPRETATION`, `VENDOR_MATCH`, `DOCUMENTATION_RISK`), unused `saveExtractedFacts()` & unused Zod schemas, `status = 'EDITING'` global 15-minute lock in `worker/src/api/mutation.ts`, flattened `AI.toMarkdown` as the primary COI/form extractor | Dead code, contradictory enums (`MATCHED` vs `CONFIRMED`), 409 concurrency bugs on parallel uploads/edits, and proven 2D-layout destruction on ACORD 25 forms (ECWA 6/9 failure). |
| **REDESIGN** | Multimodal/vision PDF-page extraction with page provenance; forgiving CSV/XLSX ingestion (header preview, US dates, QuickBooks footer handling); **Two-Tier Estimation** (Preliminary Proxy Screening vs. Verified Dispute-Ready); multi-rate class codes + carrier worksheet reconstruction; optimistic concurrency (`revision`); **Web Workspace** (desktop split-pane PDF viewer + ledger grid) alongside a focused Flutter mobile companion | Fixes the fatal usability wall (requiring manual `YYYY-MM-DD` entry on up to 1,000 payments before showing *any* number) and aligns the engine with the actual paid wedge (reconstructing carrier audit bills). |
| **CUT FROM PLAN** | 19-table generic Entity-Assertion-Relationship graph in D1; 3-LLM adversarial debate ("carrier vs. business + adjudicator"); Vectorize / AI Search RAG for state rules; 400-document P0 data gate before Sprint 1; premature S6/S7 Prevention SaaS & Broker multi-tenant specs | Over-engineering that creates months of busywork before the first paying customer. Replaced with typed D1 tables, deterministic rule modules, a lean Golden Eval Set, and paid-pilot gates. |

---

## Reading Order

1. **`IMPLEMENTATION_REDESIGN.md`** — Exact file-by-file teardown of `worker/` and `mobile/`: what to keep, delete, and re-architect before writing new features.
2. **`PRODUCT_AND_MONETIZATION.md`** — The "Audit Rescue" wedge, Two-Tier Estimation UX, Web Workspace vs. Flutter Mobile split, pricing experiments, and lean market validation.
3. **`ARCHITECTURE_AND_SCHEMA.md`** — Cloudflare Workers/D1/R2/Workflows pipeline, direct page-image extraction, concrete D1 schema migrations (`0007+`), and optimistic concurrency.
4. **`FORENSIC_RULES_AND_DOMAIN.md`** — Multi-rate arithmetic, carrier worksheet reconstruction, policy-boundary handling, SC-first static rule registry, finding schema, and dispute packet export.
5. **`EVAL_DATA_AND_SECURITY.md`** — Lean Golden Eval Set (replacing the 400-doc P0 gate), release accuracy benchmarks, security threat model, and privacy controls.
6. **`IMPLEMENTATION_SPRINTS.md`** — Five sequential sprints (S0–S4) with strict exit gates, plus the Out-of-Scope Parking Lot.
7. **`DECISION_LEDGER.md`** — Explicit architectural decision records (`D001`–`D010`) with status and revisit triggers.
