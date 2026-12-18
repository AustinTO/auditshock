-- Optimistic concurrency versioning and audit metadata (replaces global EDITING lock).
ALTER TABLE audits ADD COLUMN inputs_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE audits ADD COLUMN findings_inputs_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE audits ADD COLUMN jurisdiction TEXT NOT NULL DEFAULT 'SC';
ALTER TABLE audits ADD COLUMN workflow_mode TEXT NOT NULL DEFAULT 'PREP';
