-- Reversible vendor alias mapping and payment work-date provenance.
CREATE TABLE vendor_aliases (
  id TEXT PRIMARY KEY,
  audit_id TEXT NOT NULL,
  vendor_id TEXT NOT NULL,
  raw_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'IMPORT_EXACT',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(audit_id) REFERENCES audits(id) ON DELETE CASCADE,
  FOREIGN KEY(vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX vendor_aliases_audit_norm_unique ON vendor_aliases(audit_id, normalized_name);
CREATE INDEX vendor_aliases_audit_vendor ON vendor_aliases(audit_id, vendor_id);

ALTER TABLE payments ADD COLUMN work_date_source TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE payments ADD COLUMN excluded_reason TEXT;
ALTER TABLE payments ADD COLUMN vendor_class_code TEXT;
