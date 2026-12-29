-- Rebuild the local draft table so existing installs accept payment and expense drafts.
ALTER TABLE local_document_drafts RENAME TO local_document_drafts_v3;
DROP INDEX IF EXISTS local_document_drafts_company_type_updated_idx;
CREATE TABLE local_document_drafts (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('SALE','PURCHASE','PAYMENT','EXPENSE')),
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO local_document_drafts(id,company_id,doc_type,payload_json,created_at,updated_at)
SELECT id,company_id,doc_type,payload_json,created_at,updated_at FROM local_document_drafts_v3;
DROP TABLE local_document_drafts_v3;
CREATE INDEX IF NOT EXISTS local_document_drafts_company_type_updated_idx
  ON local_document_drafts(company_id, doc_type, updated_at DESC);
