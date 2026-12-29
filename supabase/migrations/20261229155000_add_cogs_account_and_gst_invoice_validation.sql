INSERT INTO public.accounts(company_id,code,name,account_type,is_system)
SELECT id,'5200','Cost of Goods Sold','EXPENSE',true
FROM public.companies
ON CONFLICT(company_id,code) DO NOTHING;

DO $$
DECLARE v_definition text;
BEGIN
  SELECT pg_get_functiondef('public.post_sale_invoice(uuid,uuid)'::regprocedure) INTO v_definition;
  v_definition := replace(v_definition, "code='5000'", "code='5200'");
  EXECUTE v_definition;

  SELECT pg_get_functiondef('public.save_sale_draft(uuid,uuid,uuid,date,date,text,text,text,text,text,bigint,text,jsonb)'::regprocedure) INTO v_definition;
  v_definition := replace(v_definition,
    'IF p_tax_mode NOT IN (''GST'',''NON_GST'') OR p_supply_type NOT IN (''INTRA'',''INTER'') THEN',
    'IF p_tax_mode NOT IN (''GST'',''NON_GST'') OR p_supply_type NOT IN (''INTRA'',''INTER'') THEN');
  v_definition := replace(v_definition,
    '  IF p_payment_mode NOT IN (''CASH'',''CREDIT'',''PARTIAL'')',
    '  IF p_tax_mode=''GST'' AND NOT EXISTS (SELECT 1 FROM public.company_settings cs WHERE cs.company_id=p_company_id AND btrim(cs.gstin)<>'''') THEN RAISE EXCEPTION ''Configure the business GSTIN before creating a GST invoice''; END IF;'||E'\n'||
    '  IF p_tax_mode=''GST'' AND coalesce(p_place_of_supply_state_code,'''') !~ ''^[0-9]{2}$'' THEN RAISE EXCEPTION ''Enter a valid 2-digit place-of-supply state code''; END IF;'||E'\n'||
    '  IF p_payment_mode NOT IN (''CASH'',''CREDIT'',''PARTIAL'')');
  EXECUTE v_definition;
END;
$$;