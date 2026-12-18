# AuditShock 2.0

Workers' compensation premium-audit rescue and preparation platform: reconcile subcontractor CSV/XLSX payment ledgers against reviewed coverage certificates and carrier audit worksheets, reconstruct multi-rate premiums deterministically, and export an indexed evidence packet for your broker or auditor.

Results organize documentary support under explicit user-confirmed assumptions; they do not establish legal insurance coverage or guarantee carrier acceptance.

---

## Architecture

* **Backend (`worker/`):** Cloudflare Workers (Hono `/v1` API), D1 (SQLite migrations `0001`–`0010`), private R2, Cloudflare Workflows, Email Service OTP auth, and hourly `object_cleanup` cron.
* **100% Cloudflare Workers AI (Zero Data Retention):**
  * **PDFs:** Pure-JS `pdf-lib` page inspection/splitting -> `@cf/cloudflare/clairic-flash` (1-pass non-text page triage) -> `@cf/cloudflare/clairic` (27B native PDF typed COI/policy extraction with per-field `p_null`/`confidence` degradation).
  * **Camera Photos:** `@cf/cloudflare/clef-flash` (`images[]` triage) -> `@cf/cloudflare/clairic` (`images[]`).
  * **Candidate Vendor Matching:** Deterministic alias/token similarity + `@cf/cloudflare/clef-flash` / `@cf/cloudflare/clef-2` (strictly candidate-only, never auto-confirmed).
  * **Complex Carrier Worksheets:** Escalation-only `@cf/deepseek-ai/deepseek-v4.1-flash-1214` validated deterministically against `BigInt` math.
  * **Budget Controls:** Every call logs `passes`, tokens, and micro-USD cost to `ai_usage_ledger` with per-audit spend caps ($1.00 screening / $3.00 bill rescue).
* **Desktop Web Workspace (`web/`):** React 19 + Vite + TypeScript + `pdfjs-dist` split-pane PDF evidence viewer, forgiving CSV/XLSX import mapping preview, reversible vendor alias merge/split, bulk work-date confirmation, multi-rate + modifier waterfall editor, non-overlap What-If simulator, Stripe Audit Rescue checkout, and ZIP/PDF Evidence Packet export.
* **Flutter Mobile Companion (`mobile/`):** Android/iOS capture and quick-review companion (`com.puphr.auditshock`) sharing the `/v1` API.

See [`docs/overhaul/README.md`](docs/overhaul/README.md) for the complete architecture, domain rules, and sprint plan.

---

## Run Locally

### 1. Cloudflare Worker API (`worker/`)

```sh
cd worker
npm install
cp .env.example .dev.vars
npx wrangler d1 migrations apply AUDITSHOCK_DB --local
npx wrangler dev
```

### 2. Desktop Web Workspace (`web/`)

```sh
cd web
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:5173`. Ensure `CORS_ORIGIN=http://localhost:5173` is set in `worker/.dev.vars`.

### 3. Flutter Mobile Companion (`mobile/`)

```sh
cd mobile
flutter pub get
flutter run --dart-define=AUDITSHOCK_API_URL=http://localhost:8787/v1
```

---

## Verification & Benchmarks

```sh
# Worker typecheck, SQLite/unit suites, Golden Eval fixtures, and Workerd runtime suite
cd worker
npm run check
npm run test:runtime
npm run build

# Opt-in live Cloudflare Workers AI benchmark on ECWA page 32 (requires /tmp/auditshock-ecwa-certificate.pdf & Poppler)
npx esbuild scripts/live-clairic-smoke.ts \
  --bundle --platform=node --format=esm --packages=external \
  --outfile=/tmp/auditshock-live-clairic-smoke.mjs
AUDITSHOCK_LIVE_AI=1 AUDITSHOCK_RUNS=3 node /tmp/auditshock-live-clairic-smoke.mjs

# Desktop Web Workspace
cd ../web
npm run build

# Flutter Mobile Companion
cd ../mobile
flutter analyze
flutter test
```

---

## Production Configuration

Configure D1, private R2, Workflows, Workers AI, and Email Service in `worker/wrangler.jsonc`. Set runtime secrets via `wrangler secret put`:
* `CORS_ORIGIN` (comma-separated allowed web origins)
* `WEB_APP_ORIGIN` (canonical web origin for Stripe redirects)
* `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and optional `AUDIT_RESCUE_PRICE_CENTS` (default `9900`)
* Optional `AI_GATEWAY_ID` (enforces `collectLog: false, skipCache: true` on sensitive payloads)

Apply migrations `0007`–`0010` to a backed-up staging database before production. Keep signing material, keystores, `.dev.vars`, and database backups outside version control.
