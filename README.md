# AuditShock 2.0

Workers' compensation premium-audit rescue and preparation platform: reconcile subcontractor CSV/XLSX payment ledgers against reviewed coverage certificates and carrier audit worksheets, reconstruct multi-rate premiums deterministically across 47 US private-market states (with explicit abstention on the 4 monopolistic state funds), and export an indexed evidence packet for your broker or auditor.

**Active Worker Domain:** `https://auditshock.app.puphr.com` (interim Cloudflare Worker Custom Domain until `auditshock.app` is purchased).

Results organize documentary support under explicit user-confirmed assumptions; they do not establish legal insurance coverage or guarantee carrier acceptance.

---

## Architecture (Single Cloudflare Worker Deployment — No Pages)

* **Unified Cloudflare Worker (`worker/` + `web/dist` via Workers Static Assets):**
  * Serves the Hono `/v1` API, `/health`, Cloudflare Workflows, D1 (SQLite migrations `0001`–`0011`), private R2, Email Service OTP auth, hourly `object_cleanup` cron, **and** the compiled `web/dist` funnel & desktop workspace from a single `wrangler.jsonc` (`assets.directory: "../web/dist"`, `not_found_handling: "single-page-application"`, `run_worker_first: ["/v1/*", "/health"]`).
  * Bound to custom Worker domain `auditshock.app.puphr.com` (`custom_domain: true`) with `workers_dev: true` retained during mobile transition.
  * Same-origin `/v1` API calls in production — no separate Pages project, no cross-origin CORS preflights.
* **100% Cloudflare Workers AI (Zero Data Retention):**
  * **PDFs:** Pure-JS `pdf-lib` page inspection/splitting -> `@cf/cloudflare/clairic-flash` (1-pass non-text page triage) -> `@cf/cloudflare/clairic` (27B native PDF typed COI/policy extraction with per-field `p_null`/`confidence` degradation).
  * **Camera Photos:** `@cf/cloudflare/clef-flash` (`images[]` triage) -> `@cf/cloudflare/clairic` (`images[]`).
  * **Candidate Vendor Matching:** Deterministic alias/token similarity + `@cf/cloudflare/clef-flash` / `@cf/cloudflare/clef-2` (strictly candidate-only, never auto-confirmed).
  * **Complex Carrier Worksheets:** Escalation-only `@cf/deepseek-ai/deepseek-v4.1-flash-1214` validated deterministically against `BigInt` math.
  * **Budget Controls:** Every call logs `passes`, tokens, and micro-USD cost to `ai_usage_ledger` with per-audit spend caps ($1.00 screening / $3.00 bill rescue).
* **Public Conversion Funnel & Desktop Web Workspace (`web/`):** React 19 + Vite + TypeScript + `pdfjs-dist` — interactive 51-state Exposure Calculator, state landing routes (`/rescue`, `/prep`, `/states/:code`), non-PII funnel telemetry (`POST /v1/funnel/events`), split-pane PDF evidence viewer, forgiving CSV/XLSX import mapping preview, reversible vendor alias merge/split, bulk work-date confirmation, multi-rate + modifier waterfall editor, non-overlap What-If simulator, Stripe Audit Rescue checkout, and ZIP/PDF Evidence Packet export.
* **Flutter Mobile Companion (`mobile/`):** Android/iOS capture and quick-review companion (`com.puphr.auditshock`) targeting `https://auditshock.app.puphr.com/v1` by default.

See [`docs/overhaul/README.md`](docs/overhaul/README.md) for the complete architecture, domain rules, and sprint plan.

---

## Run Locally

### 1. Install Dependencies & Build Web Assets
```sh
cd web && npm install && npm run build
cd ../worker && npm install
cp .env.example .dev.vars
npx wrangler d1 migrations apply AUDITSHOCK_DB --local
npx wrangler dev
```
Open `http://localhost:8787` to run the full funnel, desktop workspace, and `/v1` API from a single local Worker.

For fast frontend HMR during UI edits, run `cd web && npm run dev` in a second terminal (`vite.config.ts` automatically proxies `/v1` and `/health` to `http://127.0.0.1:8787`) and open `http://localhost:5173`.

### 2. Flutter Mobile Companion (`mobile/`)
```sh
cd mobile
flutter pub get
flutter run --dart-define=AUDITSHOCK_API_URL=http://localhost:8787/v1
```

---

## Verification & Benchmarks

```sh
# 1. Build Web Workspace & run Worker typecheck, unit/SQLite/Golden Eval suites, and Workerd runtime suite
cd web && npm install && npm run build
cd ../worker
npm install
npm run check
npm run test:runtime
npm run build

# 2. Opt-in live Cloudflare Workers AI benchmark on ECWA page 32 (requires /tmp/auditshock-ecwa-certificate.pdf & Poppler)
npx esbuild scripts/live-clairic-smoke.ts \
  --bundle --platform=node --format=esm --packages=external \
  --outfile=/tmp/auditshock-live-clairic-smoke.mjs
AUDITSHOCK_LIVE_AI=1 AUDITSHOCK_RUNS=3 node /tmp/auditshock-live-clairic-smoke.mjs

# 3. Flutter Mobile Companion
cd ../mobile
flutter analyze
flutter test
```

---

## Production Deployment & Custom Domain Cutover

1. **Interim Domain (`auditshock.app.puphr.com`):** Ensure `puphr.com` is an active zone in your Cloudflare account with no conflicting DNS record for `auditshock.app.puphr.com`. Cloudflare Workers Custom Domains automatically creates the DNS record and dedicated edge SSL certificate for the multi-level subdomain on `wrangler deploy`.
2. **Runtime Secrets (`wrangler secret put`):**
   * `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (webhook endpoint: `https://auditshock.app.puphr.com/v1/webhooks/stripe`), and optional `AUDIT_RESCUE_PRICE_CENTS` (default `9900`)
   * Optional `CORS_ORIGIN` (only needed for external cross-origin clients such as Flutter Web)
   * Optional `AI_GATEWAY_ID` (enforces `collectLog: false, skipCache: true` on sensitive payloads)
3. **Deploy:** Back up staging/prod D1, apply migrations `0007`–`0011`, and deploy both the Worker and web static assets atomically with `cd worker && npm run deploy`.
4. **Future Cutover to `auditshock.app`:** Once `auditshock.app` is purchased and active on Cloudflare:
   * Add `{ "pattern": "auditshock.app", "custom_domain": true }` to `worker/wrangler.jsonc` `routes` and update `WEB_APP_ORIGIN` to `https://auditshock.app` (optionally keep `auditshock.app.puphr.com` briefly or redirect it).
   * Update canonical/OG URLs in `web/index.html`, default `baseUrl` in `mobile/lib/api/api_client.dart`, and the Stripe webhook endpoint URL.
   * Keep signing material, keystores, `.dev.vars`, and database backups outside version control.
