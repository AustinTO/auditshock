-- Multi-rate policy schedules, ordered modifiers, carrier worksheet charge lines, and server-authoritative entitlements.

CREATE TABLE policy_class_rates (
  id TEXT PRIMARY KEY,
  audit_id TEXT NOT NULL,
  class_code TEXT NOT NULL,
  description TEXT,
  rate_micros_per_100 INTEGER NOT NULL,
  source_document_id TEXT,
  confirmed_by_user INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(audit_id) REFERENCES audits(id) ON DELETE CASCADE,
  FOREIGN KEY(source_document_id) REFERENCES documents(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX policy_class_rates_audit_code_unique ON policy_class_rates(audit_id, class_code);

CREATE TABLE policy_modifiers (
  id TEXT PRIMARY KEY,
  audit_id TEXT NOT NULL,
  modifier_type TEXT NOT NULL,
  label TEXT,
  factor_micros INTEGER,
  flat_cents INTEGER,
  apply_order INTEGER NOT NULL DEFAULT 0,
  confirmed_by_user INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(audit_id) REFERENCES audits(id) ON DELETE CASCADE
);

CREATE INDEX policy_modifiers_audit_order ON policy_modifiers(audit_id, apply_order);

CREATE TABLE carrier_charge_lines (
  id TEXT PRIMARY KEY,
  audit_id TEXT NOT NULL,
  source_document_id TEXT,
  source_page_number INTEGER,
  vendor_id TEXT,
  raw_label TEXT NOT NULL,
  class_code TEXT,
  work_start_date TEXT,
  work_end_date TEXT,
  billed_exposure_cents INTEGER NOT NULL,
  billed_rate_micros_per_100 INTEGER,
  billed_premium_cents INTEGER,
  review_status TEXT NOT NULL DEFAULT 'NEEDS_REVIEW',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(audit_id) REFERENCES audits(id) ON DELETE CASCADE,
  FOREIGN KEY(source_document_id) REFERENCES documents(id) ON DELETE SET NULL,
  FOREIGN KEY(vendor_id) REFERENCES vendors(id) ON DELETE SET NULL
);

CREATE INDEX carrier_charge_lines_audit ON carrier_charge_lines(audit_id);

CREATE TABLE entitlements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  audit_id TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'FREE_SCAN',
  stripe_payment_intent_id TEXT UNIQUE,
  stripe_checkout_session_id TEXT UNIQUE,
  amount_cents INTEGER,
  currency TEXT NOT NULL DEFAULT 'usd',
  granted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY(audit_id) REFERENCES audits(id) ON DELETE CASCADE
);

CREATE INDEX entitlements_user_audit ON entitlements(user_id, audit_id);
