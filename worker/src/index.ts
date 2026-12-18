import type { ScheduledController, ExecutionContext } from '@cloudflare/workers-types';
import { drainObjectCleanup } from './storage/cleanup';
import { Hono } from 'hono';
import { Bindings, Variables } from './types/env';
import { cors } from 'hono/cors';
import { api } from './api';

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.use(
  '/v1/*',
  cors({
    origin: (origin, c) => {
      if (!c.env.CORS_ORIGIN) return undefined;
      const allowed = c.env.CORS_ORIGIN.split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      return allowed.includes(origin) ? origin : undefined;
    },
    allowHeaders: ['Content-Type', 'Authorization', 'If-Match'],
    allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  })
);
app.get('/health', (c) => c.json({ status: 'ok' }));
app.use('/v1/*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
});
app.route('/v1', api);

// Serve SPA & static funnel assets via Workers Static Assets when invoked for non-API paths.
app.all('*', async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.notFound();
});

export { AuditWorkflow } from './workflow';

export default {
  fetch: app.fetch,
  scheduled(_controller: ScheduledController, env: Bindings, ctx: ExecutionContext) {
    ctx.waitUntil(drainObjectCleanup(env));
  },
};
