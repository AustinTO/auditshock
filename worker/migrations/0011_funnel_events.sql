-- Non-PII conversion funnel telemetry (allowlisted event types only; zero emails, names, or financial data).
CREATE TABLE funnel_events (
  id TEXT PRIMARY KEY,
  event_name TEXT NOT NULL,
  workflow_mode TEXT,
  jurisdiction TEXT,
  utm_source TEXT,
  utm_campaign TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX funnel_events_name_created ON funnel_events(event_name, created_at);
