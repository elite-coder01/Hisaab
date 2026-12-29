DO $$
DECLARE v_definition text;
BEGIN
  SELECT pg_get_functiondef('private.guard_stock_movement()'::regprocedure) INTO v_definition;
  v_definition := replace(
    v_definition,
    'IF NOT private.has_company_role(NEW.company_id, ARRAY[''OWNER'',''MANAGER'']) THEN',
    'IF (NEW.movement_type = ''SALE'' AND NOT private.has_company_role(NEW.company_id, ARRAY[''OWNER'',''MANAGER'',''STAFF''])) OR (NEW.movement_type <> ''SALE'' AND NOT private.has_company_role(NEW.company_id, ARRAY[''OWNER'',''MANAGER''])) THEN'
  );
  EXECUTE v_definition;

  SELECT pg_get_functiondef('public.post_sale_invoice(uuid,uuid)'::regprocedure) INTO v_definition;
  v_definition := replace(v_definition,
    '||''-''||right((extract(year FROM v_sale.invoice_date)::int+1)::text,2)',
    '||''-''||(extract(year FROM v_sale.invoice_date)::int+1)::text');
  v_definition := replace(v_definition,
    '||''-''||right(extract(year FROM v_sale.invoice_date)::int::text,2)',
    '||''-''||extract(year FROM v_sale.invoice_date)::int::text');
  EXECUTE v_definition;
END;
$$;