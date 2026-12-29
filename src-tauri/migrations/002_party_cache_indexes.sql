CREATE INDEX IF NOT EXISTS cached_entities_company_type_cache_idx
  ON cached_entities(company_id, entity_type, cached_at DESC);
CREATE INDEX IF NOT EXISTS sync_outbox_company_status_created_idx
  ON sync_outbox(company_id, status, created_at ASC);
