import { D1Database, R2Bucket, Ai, Workflow, SendEmail, Fetcher } from '@cloudflare/workers-types';

export type Bindings = {
  AUDITSHOCK_DB: D1Database;
  AUDITSHOCK_DOCS: R2Bucket;
  AI: Ai;
  AUDIT_WORKFLOW: Workflow;
  EMAIL: SendEmail;
  EMAIL_FROM: string;
  ASSETS?: Fetcher;
  CORS_ORIGIN?: string;
  AI_GATEWAY_ID?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  AUDIT_RESCUE_PRICE_CENTS?: string;
  WEB_APP_ORIGIN?: string;
};

export type Variables = {
  userId: string;
  mutationAuditId?: string;
  mutationExpectedVersion?: number;
  mutationEnforceVersion?: boolean;
};
