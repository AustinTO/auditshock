# AuditShock 2.0 Funnel Site & Desktop Web Workspace (Workers Static Assets)

Served directly from the **same Cloudflare Worker** (`worker/wrangler.jsonc` `assets` binding) — no Cloudflare Pages project required, zero cross-origin CORS overhead in production, and same-origin `/v1` API calls.

## How Routing Works in Cloudflare Workers
Configured in `worker/wrangler.jsonc`:
* `assets.directory`: `../web/dist`
* `assets.not_found_handling`: `"single-page-application"` — serves `index.html` cleanly at the edge for `/`, `/rescue`, `/prep`, `/states/sc`, `/states/ny`, etc. (zero Worker invocations for static assets & page loads)
* `assets.run_worker_first`: `["/v1/*", "/health"]` — guarantees API and health routes always invoke the Worker script first, even on direct browser navigation
* `web/public/_headers` — natively applied by Workers Static Assets to static responses

## Clean Funnel Entry Routes
* `/` — Primary Audit Bill Rescue funnel + interactive 51-state Exposure Calculator
* `/rescue` — High-intent Audit Bill Rescue landing (`workflow_mode=BILL_RESCUE`)
* `/prep` — Upcoming Audit Prep landing (`workflow_mode=PREP`)
* `/states/sc`, `/states/tx`, `/states/ny`, `/states/ca`, etc. — State-targeted landing pages pre-selecting that state in the calculator, state alert banner, OTP signup, and new audit form
* Query params supported: `?intent=bill|prep&state=SC&utm_source=...&utm_campaign=...`

## Run Locally

### Option A: Single-Origin Vite HMR + Local Worker (Fastest Dev Loop)
In terminal 1:
```sh
cd worker
npm install
npx wrangler d1 migrations apply AUDITSHOCK_DB --local
npx wrangler dev
```
In terminal 2 (`vite.config.ts` proxies `/v1` and `/health` to `http://127.0.0.1:8787` automatically):
```sh
cd web
npm install
npm run dev
```
Open `http://localhost:5173`.

### Option B: Full Bundled Worker Preview (Exact Production Behavior)
```sh
cd web && npm install && npm run build
cd ../worker && npx wrangler dev
```
Open `http://localhost:8787` — serves both the compiled web funnel/workspace and `/v1/*` API from one Worker.

## Deploy (Single Worker)
```sh
cd worker
npm run deploy
```
Runs `npm --prefix ../web run build && wrangler deploy`, uploading both the Worker script and `web/dist` static assets atomically in one Worker version.
