DO $$
DECLARE v_definition text;
BEGIN
  SELECT pg_get_functiondef('public.save_sale_draft(uuid,uuid,uuid,date,date,text,text,text,text,text,bigint,text,jsonb)'::regprocedure) INTO v_definition;
  v_definition := replace(v_definition,'v_qty numeric(18,3);','v_qty numeric;');
  v_definition := replace(v_definition,
    'IF p_tax_mode NOT IN (''GST'',''NON_GST'') OR p_supply_type NOT IN (''INTRA'',''INTER'') THEN',
    'IF p_tax_mode IS NULL OR p_tax_mode NOT IN (''GST'',''NON_GST'') OR p_supply_type IS NULL OR p_supply_type NOT IN (''INTRA'',''INTER'') THEN');
  v_definition := replace(v_definition,
    'IF p_payment_mode NOT IN (''CASH'',''CREDIT'',''PARTIAL'') OR p_payment_method NOT IN (''CASH'',''UPI'',''BANK'',''CHEQUE'',''OTHER'') THEN',
    'IF p_payment_mode IS NULL OR p_payment_mode NOT IN (''CASH'',''CREDIT'',''PARTIAL'') OR p_payment_method IS NULL OR p_payment_method NOT IN (''CASH'',''UPI'',''BANK'',''CHEQUE'',''OTHER'') THEN');
  v_definition := replace(v_definition,
    'IF jsonb_typeof(p_lines) <> ''array'' OR jsonb_array_length(p_lines) = 0 OR jsonb_array_length(p_lines) > 100 THEN',
    'IF p_lines IS NULL OR jsonb_typeof(p_lines) <> ''array'' OR jsonb_array_length(p_lines) = 0 OR jsonb_array_length(p_lines) > 100 THEN');
  v_definition := replace(v_definition,
    'IF v_qty <= 0 OR v_qty::text IN (''NaN'',''Infinity'',''-Infinity'') OR v_qty > 999999999 THEN',
    'IF v_qty IS NULL OR v_qty <= 0 OR v_qty::text IN (''NaN'',''Infinity'',''-Infinity'') OR v_qty > 999999999 OR v_qty <> round(v_qty,3) THEN');
  v_definition := replace(v_definition,
    'IF v_price < 0 OR v_discount < 0 OR v_tax_rate NOT BETWEEN 0 AND 2800 THEN',
    'IF v_price IS NULL OR v_price < 0 OR v_discount < 0 OR v_tax_rate NOT IN (0,500,1200,1800,2800) THEN');
  EXECUTE v_definition;

  SELECT pg_get_functiondef('private.initialize_company()'::regprocedure) INTO v_definition;
  v_definition := replace(v_definition,
    '  v_fy := case when extract(month from current_date) >= new.financial_year_start_month',
    '  insert into public.accounts(company_id,code,name,account_type,is_system) values (new.id,''5200'',''Cost of Goods Sold'',''EXPENSE'',true);'||E'\n'||
    '  v_fy := case when extract(month from current_date) >= new.financial_year_start_month');
  EXECUTE v_definition;
END;
$$;