# AuditShock 2.0 Desktop Web Workspace

Primary desktop investigation workspace for workers' compensation premium-audit rescue and preparation. Hosted as static assets on Cloudflare Pages / Workers Static Assets and backed by the existing `/v1` Cloudflare Worker API.

## Run Locally

```sh
cd web
npm install
VITE_AUDITSHOCK_API_URL=http://localhost:8787/v1 npm run dev
```

Configure `CORS_ORIGIN=http://localhost:5173` on the local Worker (`worker/.dev.vars`) so authenticated browser requests and `If-Match` / `Authorization` headers succeed.

## Build for Cloudflare Pages

```sh
cd web
VITE_AUDITSHOCK_API_URL=https://auditshock-api.austintaylorodell.workers.dev/v1 npm run build
```

Deploy `web/dist` to Cloudflare Pages and add the production web origin to `CORS_ORIGIN` and `WEB_APP_ORIGIN` in the Worker configuration.
