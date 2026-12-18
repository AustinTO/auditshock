# AuditShock 2.0 Funnel Site & Desktop Web Workspace

Single Cloudflare Pages deployment serving both the **public Audit Rescue conversion funnel** (landing page, instant 51-state Exposure Calculator, state coverage checker, pricing, FAQ, non-PII funnel telemetry) and the **authenticated Desktop Investigation Workspace** (`pdf.js` split-pane viewer, CSV/XLSX import wizard, multi-rate reconstruction, What-If simulator, Stripe unlock, ZIP packet export).

## Clean Funnel Entry Routes (SPA via `public/_redirects`)
* `/` — Primary Audit Bill Rescue funnel + interactive Exposure Calculator
* `/rescue` — High-intent Audit Bill Rescue landing (`workflow_mode=BILL_RESCUE`)
* `/prep` — Upcoming Audit Prep landing (`workflow_mode=PREP`)
* `/states/sc`, `/states/tx`, `/states/ny`, `/states/ca`, etc. — State-targeted landing pages pre-selecting that state in the calculator, state alert banner, OTP signup, and new audit form
* Query params supported: `?intent=bill|prep&state=SC&utm_source=...&utm_campaign=...`

## Run Locally

```sh
cd web
npm install
cp .env.example .env.local
npm run dev
```

Ensure `CORS_ORIGIN=http://localhost:5173` is set in `worker/.dev.vars` so authenticated API requests and non-PII funnel events (`POST /v1/funnel/events`) succeed locally.

## Build & Deploy to Cloudflare Pages

```sh
cd web
VITE_AUDITSHOCK_API_URL=https://auditshock-api.austintaylorodell.workers.dev/v1 npm run build
```

Deploy `web/dist` to Cloudflare Pages (includes `public/_headers` security headers and `public/_redirects` SPA fallback) and set `CORS_ORIGIN` + `WEB_APP_ORIGIN` on the Worker.
