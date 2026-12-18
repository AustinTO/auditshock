-- Multi-page document provenance and Cloudflare Workers AI usage/cost ledger.
CREATE TABLE document_pages (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  audit_id TEXT NOT NULL,
  page_number INTEGER NOT NULL,
  page_type TEXT NOT NULL DEFAULT 'other',
  readable_prob REAL,
  placeholder_prob REAL,
  processing_status TEXT NOT NULL DEFAULT 'PENDING',
  review_error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE,
  FOREIGN KEY(audit_id) REFERENCES audits(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX document_pages_doc_page_unique ON document_pages(document_id, page_number);
CREATE INDEX document_pages_audit ON document_pages(audit_id);

ALTER TABLE coverage_records ADD COLUMN source_page_number INTEGER;
ALTER TABLE coverage_records ADD COLUMN field_confidence_json TEXT;
ALTER TABLE coverage_records ADD COLUMN extraction_model TEXT;
ALTER TABLE coverage_records ADD COLUMN extraction_version TEXT;
ALTER TABLE coverage_records ADD COLUMN is_placeholder INTEGER NOT NULL DEFAULT 0;

CREATE TABLE ai_usage_ledger (
  id TEXT PRIMARY KEY,
  audit_id TEXT NOT NULL,
  document_id TEXT,
  page_number INTEGER,
  stage TEXT NOT NULL,
  model_id TEXT NOT NULL,
  passes INTEGER NOT NULL DEFAULT 1,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cached_input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_micros INTEGER NOT NULL DEFAULT 0,
  elapsed_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(audit_id) REFERENCES audits(id) ON DELETE CASCADE,
  FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
);

CREATE INDEX ai_usage_ledger_audit ON ai_usage_ledger(audit_id);
