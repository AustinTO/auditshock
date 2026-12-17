# AuditShock 2.0 Overhaul Plan

**Status:** Revised planning baseline on `plan/auditshock-2-intelligence-overhaul` (no production changes or merges until approved).

**Hard Platform Constraint:** All AI inference runs **100% on current Cloudflare Workers AI offerings** (`env.AI.run()`, Cloudflare-hosted, Zero Data Retention) — zero external LLM APIs, zero third-party OCR vendors, and zero server-side PDF rasterizer containers.

---

## Executive Verdict: Keep, Redesign, Cut

| Decision | Scope | Why |
| :--- | :--- | :--- |
| **KEEP** | `worker/src/parsers/money.ts`, `rules/exposure.ts` (`BigInt` cents), `rules/coverage.ts` (adjacent policy stitching), OTP/session auth + rate limiting, private R2 + `object_cleanup` cron, `AuditWorkflow` `runId` superseding guard, Miniflare/Workerd runtime test suite, Workers AI binding (`env.AI`) | Empirically verified, high-hygiene foundation. Do not rewrite working security or exact arithmetic. |
| **THROW OUT** | `worker/src/matching/vendor-match.ts` (dead code with rejected `CLEF_AUTO_ACCEPT`), unused Clef packs (`COI_INTERPRETATION`, `DOCUMENTATION_RISK`), unused `saveExtractedFacts()` & unused Zod schemas, `status = 'EDITING'` global 15-minute lock in `worker/src/api/mutation.ts`, `AI.toMarkdown` + Llama 3.3 70B as the primary COI/form extractor | Dead code, contradictory enums (`MATCHED` vs `CONFIRMED`), 409 concurrency bugs on parallel uploads/edits, and proven 2D-layout destruction on ACORD 25 forms (ECWA 6/9 failure). |
| **REDESIGN** | **100% Cloudflare Workers AI native extraction:** `@cf/cloudflare/clairic` & `@cf/cloudflare/clairic-flash` (native PDF `documents[]` + `images[]`, typed outputs with `p_null`/`confidence`), `@cf/cloudflare/clef-2` & `@cf/cloudflare/clef-flash` (image triage + structured vendor-alias/conflict scoring), and `@cf/deepseek-ai/deepseek-v4.1-flash-1214` (escalation-only for complex carrier worksheet tables); `pdf-lib` in-Worker page splitting; forgiving CSV/XLSX ingestion; **Two-Tier Estimation** (Preliminary Proxy vs. Verified Dispute-Ready); multi-rate class codes + carrier worksheet reconstruction; optimistic concurrency (`inputs_version`); **Web Workspace** (`pdf.js` split-pane viewer + ledger grid) + focused Flutter mobile companion | Fixes the ECWA layout failure without leaving Workers AI or adding containers, removes the fatal manual-date UX wall, and aligns the engine with the paid Audit Rescue wedge. |
| **CUT FROM PLAN** | External LLM API providers; server-side PDF-to-image rasterizer containers; 19-table generic Entity-Assertion-Relationship graph in D1; 3-LLM adversarial debate ("carrier vs. business + adjudicator"); Vectorize / EmbeddingGemma 2 / AI Search RAG for state rules; 400-document P0 data gate before Sprint 1; premature S6/S7 Prevention SaaS & Broker multi-tenant specs | Over-engineering that creates months of busywork before the first paying customer. Replaced with native Workers AI models, typed D1 tables, static SC rule modules, a Lean Golden Set, and paid-pilot gates. |

---

## Reading Order

1. **`IMPLEMENTATION_REDESIGN.md`** — File-by-file teardown of `worker/` and `mobile/`: what to keep, delete, and re-architect before writing new features.
2. **`PRODUCT_AND_MONETIZATION.md`** — The "Audit Rescue" wedge, Two-Tier Estimation UX, Web Workspace vs. Flutter Mobile split, pricing experiments, and lean market validation.
3. **`ARCHITECTURE_AND_SCHEMA.md`** — 100% Cloudflare Workers AI model routing (`clairic`, `clairic-flash`, `clef-2`, `clef-flash`, `deepseek-v4.1-flash-1214`), Clairic pass-billing guardrails, `pdf-lib` page slicing, D1 migrations (`0007`–`0010`), and optimistic concurrency.
4. **`FORENSIC_RULES_AND_DOMAIN.md`** — Multi-rate arithmetic, carrier worksheet reconstruction, policy-boundary handling, SC-first static rule registry, finding schema, and dispute packet export.
5. **`EVAL_DATA_AND_SECURITY.md`** — Lean Golden Eval Set, ECWA 9/9 release gate, security threat model, and Workers AI Zero Data Retention controls.
6. **`IMPLEMENTATION_SPRINTS.md`** — Five sequential sprints (S0–S4) with strict exit gates, plus the Out-of-Scope Parking Lot.
7. **`DECISION_LEDGER.md`** — Architectural decision records (`D001`–`D010`) with status and revisit triggers.
