CREATE TABLE IF NOT EXISTS local_document_drafts (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('SALE','PURCHASE','PAYMENT','EXPENSE')),
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS local_document_drafts_company_type_updated_idx
  ON local_document_drafts(company_id, doc_type, updated_at DESC);
