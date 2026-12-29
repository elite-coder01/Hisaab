BEGIN;
ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS tax_mode text NOT NULL DEFAULT 'NON_GST',
  ADD COLUMN IF NOT EXISTS supply_type text NOT NULL DEFAULT 'INTRA',
  ADD COLUMN IF NOT EXISTS place_of_supply_state_code text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS payment_mode text NOT NULL DEFAULT 'CREDIT',
  ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'CASH',
  ADD COLUMN IF NOT EXISTS paid_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE public.sale_items
  ADD COLUMN IF NOT EXISTS tax_rate_bps integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_type text NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS hsn_code text NOT NULL DEFAULT '';
ALTER TABLE public.sales ADD CONSTRAINT sales_tax_mode_check CHECK (tax_mode IN ('GST','NON_GST'));
ALTER TABLE public.sales ADD CONSTRAINT sales_supply_type_check CHECK (supply_type IN ('INTRA','INTER'));
ALTER TABLE public.sales ADD CONSTRAINT sales_payment_mode_check CHECK (payment_mode IN ('CASH','CREDIT','PARTIAL'));
ALTER TABLE public.sales ADD CONSTRAINT sales_payment_method_check CHECK (payment_method IN ('CASH','UPI','BANK','CHEQUE','OTHER'));
ALTER TABLE public.sales ADD CONSTRAINT sales_paid_nonnegative_check CHECK (paid_paise >= 0 AND paid_paise <= total_paise);
ALTER TABLE public.sale_items ADD CONSTRAINT sale_items_tax_rate_check CHECK (tax_rate_bps BETWEEN 0 AND 2800);
CREATE UNIQUE INDEX IF NOT EXISTS sales_company_invoice_number_uidx ON public.sales(company_id,invoice_number);
INSERT INTO public.accounts(company_id,code,name,account_type,is_system)
SELECT c.id,x.code,x.name,x.account_type,true FROM public.companies c
CROSS JOIN (VALUES ('2100','CGST Payable','LIABILITY'),('2110','SGST Payable','LIABILITY'),('2120','IGST Payable','LIABILITY'),('5200','Cost of Goods Sold','EXPENSE')) x(code,name,account_type)
ON CONFLICT(company_id,code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.save_sale_draft(p_company_id uuid, p_sale_id uuid, p_customer_id uuid, p_invoice_date date, p_due_date date, p_tax_mode text, p_supply_type text, p_place_of_supply_state_code text, p_payment_mode text, p_payment_method text, p_paid_paise bigint, p_notes text, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_sale_id uuid := coalesce(p_sale_id, gen_random_uuid());
  v_customer uuid;
  v_line jsonb;
  v_product_id uuid;
  v_description text;
  v_qty numeric;
  v_price bigint;
  v_discount bigint;
  v_tax_rate integer;
  v_tax bigint;
  v_base bigint;
  v_line_total bigint;
  v_subtotal bigint := 0;
  v_discount_total bigint := 0;
  v_tax_total bigint := 0;
  v_count integer := 0;
  v_unit text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT private.has_company_role(p_company_id, ARRAY['OWNER','MANAGER','STAFF']) THEN
    RAISE EXCEPTION 'You do not have permission to create sales';
  END IF;
  IF p_tax_mode IS NULL OR p_tax_mode NOT IN ('GST','NON_GST') OR p_supply_type IS NULL OR p_supply_type NOT IN ('INTRA','INTER') THEN
    RAISE EXCEPTION 'Invalid tax configuration';
  END IF;
  IF p_tax_mode='GST' AND NOT EXISTS (SELECT 1 FROM public.company_settings cs WHERE cs.company_id=p_company_id AND btrim(cs.gstin)<>'') THEN RAISE EXCEPTION 'Configure the business GSTIN before creating a GST invoice'; END IF;
  IF p_tax_mode='GST' AND coalesce(p_place_of_supply_state_code,'') !~ '^[0-9]{2}$' THEN RAISE EXCEPTION 'Enter a valid 2-digit place-of-supply state code'; END IF;
  IF p_payment_mode IS NULL OR p_payment_mode NOT IN ('CASH','CREDIT','PARTIAL') OR p_payment_method IS NULL OR p_payment_method NOT IN ('CASH','UPI','BANK','CHEQUE','OTHER') THEN
    RAISE EXCEPTION 'Invalid payment configuration';
  END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 OR jsonb_array_length(p_lines) > 100 THEN
    RAISE EXCEPTION 'An invoice must contain between 1 and 100 items';
  END IF;
  IF p_customer_id IS NULL THEN RAISE EXCEPTION 'Select a customer for the invoice'; END IF;
  SELECT id INTO v_customer FROM public.customers
  WHERE company_id = p_company_id AND id = p_customer_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Customer not found or archived'; END IF;

  INSERT INTO public.sales(
    id,company_id,invoice_number,customer_id,invoice_date,due_date,status,
    subtotal_paise,discount_paise,tax_paise,total_paise,notes,version,
    created_by,updated_by,tax_mode,supply_type,place_of_supply_state_code,
    payment_mode,payment_method,paid_paise
  ) VALUES (
    v_sale_id,p_company_id,'DRAFT-'||replace(v_sale_id::text,'-',''),v_customer,
    coalesce(p_invoice_date,current_date),p_due_date,'DRAFT',0,0,0,0,
    coalesce(p_notes,''),1,v_user,v_user,p_tax_mode,p_supply_type,
    coalesce(p_place_of_supply_state_code,''),p_payment_mode,p_payment_method,0
  )
  ON CONFLICT (id) DO UPDATE SET
    customer_id=excluded.customer_id,invoice_date=excluded.invoice_date,due_date=excluded.due_date,
    notes=excluded.notes,updated_by=v_user,updated_at=now(),version=public.sales.version+1,
    tax_mode=excluded.tax_mode,supply_type=excluded.supply_type,
    place_of_supply_state_code=excluded.place_of_supply_state_code,
    payment_mode=excluded.payment_mode,payment_method=excluded.payment_method
  WHERE public.sales.company_id=p_company_id AND public.sales.status='DRAFT';

  IF NOT FOUND THEN RAISE EXCEPTION 'Draft not found, already posted, or not editable'; END IF;

  DELETE FROM public.sale_items WHERE company_id=p_company_id AND sale_id=v_sale_id;

  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines)
  LOOP
    v_count := v_count + 1;
    v_product_id := nullif(v_line->>'product_id','')::uuid;
    v_description := btrim(coalesce(v_line->>'description',''));
    v_qty := (v_line->>'quantity')::numeric;
    v_price := (v_line->>'unit_price_paise')::bigint;
    v_discount := coalesce(nullif(v_line->>'discount_paise','')::bigint,0);
    v_tax_rate := CASE WHEN p_tax_mode='GST' THEN coalesce(nullif(v_line->>'tax_rate_bps','')::integer,0) ELSE 0 END;
    IF v_qty IS NULL OR v_qty <= 0 OR v_qty::text IN ('NaN','Infinity','-Infinity') OR v_qty > 999999999 OR v_qty <> round(v_qty,3) THEN
      RAISE EXCEPTION 'Invalid quantity on invoice line %',v_count;
    END IF;
    IF v_price IS NULL OR v_price < 0 OR v_discount < 0 OR v_tax_rate NOT IN (0,500,1200,1800,2800) THEN
      RAISE EXCEPTION 'Invalid price, discount or tax rate on invoice line %',v_count;
    END IF;
    IF v_product_id IS NOT NULL THEN
      SELECT p.name,p.unit_name INTO v_description,v_unit
      FROM public.products p
      WHERE p.company_id=p_company_id AND p.id=v_product_id AND p.deleted_at IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION 'Product on line % not found or archived',v_count; END IF;
    END IF;
    IF v_description='' THEN RAISE EXCEPTION 'Description is required on line %',v_count; END IF;
    v_base := round(v_qty*v_price)::bigint;
    IF v_discount > v_base THEN RAISE EXCEPTION 'Discount exceeds line amount on line %',v_count; END IF;
    v_tax := round((v_base-v_discount)*v_tax_rate/10000.0)::bigint;
    v_line_total := v_base-v_discount+v_tax;

    INSERT INTO public.sale_items(
      company_id,sale_id,product_id,description,quantity,unit_price_paise,
      discount_paise,tax_paise,line_total_paise,tax_rate_bps,tax_type,hsn_code
    ) VALUES (
      p_company_id,v_sale_id,v_product_id,v_description,v_qty,v_price,
      v_discount,v_tax,v_line_total,v_tax_rate,
      CASE WHEN p_tax_mode='NON_GST' OR v_tax_rate=0 THEN 'NONE'
        WHEN p_supply_type='INTER' THEN 'IGST' ELSE 'CGST_SGST' END,
      coalesce(v_line->>'hsn_code','')
    );
    v_subtotal := v_subtotal+v_base;
    v_discount_total := v_discount_total+v_discount;
    v_tax_total := v_tax_total+v_tax;
  END LOOP;

  UPDATE public.sales SET
    subtotal_paise=v_subtotal,discount_paise=v_discount_total,tax_paise=v_tax_total,
    total_paise=v_subtotal-v_discount_total+v_tax_total,
    paid_paise=CASE WHEN p_payment_mode='CASH' THEN v_subtotal-v_discount_total+v_tax_total
      WHEN p_payment_mode='CREDIT' THEN 0 ELSE coalesce(p_paid_paise,0) END,
    updated_at=now(),updated_by=v_user
  WHERE id=v_sale_id AND company_id=p_company_id AND status='DRAFT';

  IF p_payment_mode='CASH' AND coalesce(p_paid_paise,0) NOT IN (0,v_subtotal-v_discount_total+v_tax_total) THEN
    RAISE EXCEPTION 'Cash sale is paid in full; do not pass a partial amount';
  END IF;
  IF p_payment_mode='CREDIT' AND coalesce(p_paid_paise,0) <> 0 THEN
    RAISE EXCEPTION 'Credit sale cannot have an advance amount';
  END IF;
  IF p_payment_mode='PARTIAL' AND (coalesce(p_paid_paise,0) <= 0 OR p_paid_paise >= v_subtotal-v_discount_total+v_tax_total) THEN
    RAISE EXCEPTION 'Partial payment must be greater than zero and less than invoice total';
  END IF;
  RETURN v_sale_id;
END;
$function$

CREATE OR REPLACE FUNCTION public.post_sale_invoice(p_company_id uuid, p_sale_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_sale public.sales%rowtype;
  v_company_month smallint;
  v_fy text;
  v_seq record;
  v_invoice_number text;
  v_customer_name text;
  v_cash_account uuid;
  v_ar_account uuid;
  v_sales_account uuid;
  v_inventory_account uuid;
  v_cogs_account uuid;
  v_cgst_account uuid;
  v_sgst_account uuid;
  v_igst_account uuid;
  v_payment_id uuid;
  v_receipt_number text;
  v_journal_id uuid := gen_random_uuid();
  v_paid bigint;
  v_due bigint;
  v_net_sales bigint;
  v_cgst bigint := 0;
  v_sgst bigint := 0;
  v_igst bigint := 0;
  v_cogs bigint := 0;
  v_qty numeric(18,3);
  v_available numeric(18,3);
  v_value numeric;
  v_avg_cost bigint;
  v_item record;
  v_account_id uuid;
  v_journal_no text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT private.has_company_role(p_company_id,ARRAY['OWNER','MANAGER','STAFF']) THEN
    RAISE EXCEPTION 'You do not have permission to post sales';
  END IF;
  SELECT * INTO v_sale FROM public.sales
  WHERE company_id=p_company_id AND id=p_sale_id FOR UPDATE;
  IF NOT FOUND OR v_sale.status<>'DRAFT' THEN
    RAISE EXCEPTION 'Only an existing draft invoice can be posted';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.sale_items WHERE company_id=p_company_id AND sale_id=p_sale_id) THEN
    RAISE EXCEPTION 'Invoice has no line items';
  END IF;
  SELECT c.financial_year_start_month INTO v_company_month FROM public.companies c WHERE c.id=p_company_id;
  v_fy := CASE WHEN extract(month FROM v_sale.invoice_date)>=v_company_month
    THEN extract(year FROM v_sale.invoice_date)::int::text||'-'||(extract(year FROM v_sale.invoice_date)::int+1)::text
    ELSE (extract(year FROM v_sale.invoice_date)::int-1)::text||'-'||extract(year FROM v_sale.invoice_date)::int::text END;
  UPDATE public.document_sequences SET next_number=next_number+1
  WHERE company_id=p_company_id AND document_type='SALE' AND financial_year=v_fy
  RETURNING prefix,(next_number-1) AS allocated_number INTO v_seq;
  IF NOT FOUND THEN
    INSERT INTO public.document_sequences(company_id,document_type,financial_year,prefix,next_number)
    VALUES(p_company_id,'SALE',v_fy,'INV',2) RETURNING prefix,1::bigint AS allocated_number INTO v_seq;
  END IF;
  v_invoice_number := v_seq.prefix||'/'||v_fy||'/'||lpad(v_seq.allocated_number::text,5,'0');

  SELECT name INTO v_customer_name FROM public.customers
  WHERE company_id=p_company_id AND id=v_sale.customer_id AND deleted_at IS NULL;
  IF v_customer_name IS NULL THEN RAISE EXCEPTION 'Customer is missing or archived'; END IF;

  SELECT id INTO v_cash_account FROM public.accounts WHERE company_id=p_company_id AND code=CASE WHEN v_sale.payment_method='CASH' THEN '1000' ELSE '1010' END AND is_active;
  SELECT id INTO v_ar_account FROM public.accounts WHERE company_id=p_company_id AND code='1100' AND is_active;
  SELECT id INTO v_sales_account FROM public.accounts WHERE company_id=p_company_id AND code='4000' AND is_active;
  SELECT id INTO v_inventory_account FROM public.accounts WHERE company_id=p_company_id AND code='1200' AND is_active;
  SELECT id INTO v_cogs_account FROM public.accounts WHERE company_id=p_company_id AND code='5200' AND is_active;
  SELECT id INTO v_cgst_account FROM public.accounts WHERE company_id=p_company_id AND code='2100' AND is_active;
  SELECT id INTO v_sgst_account FROM public.accounts WHERE company_id=p_company_id AND code='2110' AND is_active;
  SELECT id INTO v_igst_account FROM public.accounts WHERE company_id=p_company_id AND code='2120' AND is_active;
  IF v_cash_account IS NULL OR v_ar_account IS NULL OR v_sales_account IS NULL OR v_inventory_account IS NULL OR v_cogs_account IS NULL THEN
    RAISE EXCEPTION 'Required system accounts are missing. Check the chart of accounts.';
  END IF;

  FOR v_item IN SELECT si.*,p.track_inventory FROM public.sale_items si
    LEFT JOIN public.products p ON p.company_id=si.company_id AND p.id=si.product_id
    WHERE si.company_id=p_company_id AND si.sale_id=p_sale_id
  LOOP
    IF v_item.product_id IS NOT NULL AND coalesce(v_item.track_inventory,false) THEN
      SELECT coalesce(sum(sm.quantity_delta),0),coalesce(sum(sm.quantity_delta*sm.unit_cost_paise),0)
      INTO v_available,v_value FROM public.stock_movements sm
      WHERE sm.company_id=p_company_id AND sm.product_id=v_item.product_id;
      IF v_available < v_item.quantity THEN
        RAISE EXCEPTION 'Insufficient stock for %. Available %, required %',v_item.description,v_available,v_item.quantity;
      END IF;
      v_avg_cost := CASE WHEN v_available>0 THEN round(v_value/v_available)::bigint ELSE 0 END;
      v_cogs := v_cogs+round(v_item.quantity*v_avg_cost)::bigint;
      INSERT INTO public.stock_movements(
        company_id,product_id,warehouse_id,movement_type,quantity_delta,
        unit_cost_paise,reference_type,reference_id,reason,created_by
      )
      SELECT p_company_id,v_item.product_id,w.id,'SALE',-v_item.quantity,v_avg_cost,
        'SALE',p_sale_id,'Sale invoice '||v_invoice_number,v_user
      FROM public.warehouses w
      WHERE w.company_id=p_company_id
      ORDER BY w.is_default DESC,w.created_at LIMIT 1;
    END IF;
    IF v_item.tax_type='IGST' THEN v_igst:=v_igst+v_item.tax_paise;
    ELSIF v_item.tax_type='CGST_SGST' THEN
      v_cgst:=v_cgst+(v_item.tax_paise/2);
      v_sgst:=v_sgst+(v_item.tax_paise-v_item.tax_paise/2);
    END IF;
  END LOOP;

  v_paid:=v_sale.paid_paise;
  v_due:=v_sale.total_paise-v_paid;
  v_net_sales:=v_sale.subtotal_paise-v_sale.discount_paise;

  UPDATE public.sales SET invoice_number=v_invoice_number,status='POSTED',
    updated_by=v_user,updated_at=now(),version=version+1
  WHERE id=p_sale_id AND company_id=p_company_id AND status='DRAFT';

  INSERT INTO public.journal_entries(
    id,company_id,entry_number,entry_date,memo,source_type,source_id,status,created_by
  ) VALUES(
    v_journal_id,p_company_id,'SALE-'||v_invoice_number,v_sale.invoice_date,
    'Sales invoice '||v_invoice_number,'SALE',p_sale_id,'DRAFT',v_user
  );

  IF v_paid>0 THEN
    v_payment_id:=gen_random_uuid();
    UPDATE public.document_sequences SET next_number=next_number+1
    WHERE company_id=p_company_id AND document_type='RECEIPT' AND financial_year=v_fy
    RETURNING prefix,(next_number-1) AS allocated_number INTO v_seq;
    IF NOT FOUND THEN
      INSERT INTO public.document_sequences(company_id,document_type,financial_year,prefix,next_number)
      VALUES(p_company_id,'RECEIPT',v_fy,'REC',2) RETURNING prefix,1::bigint AS allocated_number INTO v_seq;
    END IF;
    v_receipt_number:=v_seq.prefix||'/'||v_fy||'/'||lpad(v_seq.allocated_number::text,5,'0');

    INSERT INTO public.payments(
      id,company_id,document_number,transaction_type,customer_id,account_id,
      transaction_date,amount_paise,method,reference,notes,status,created_by
    ) VALUES(
      v_payment_id,p_company_id,v_receipt_number,'RECEIPT',v_sale.customer_id,
      v_cash_account,v_sale.invoice_date,v_paid,v_sale.payment_method,v_invoice_number,
      'Receipt against sales invoice '||v_invoice_number,'DRAFT',v_user
    );
    INSERT INTO public.payment_allocations(company_id,payment_id,sale_id,amount_paise)
    VALUES(p_company_id,v_payment_id,p_sale_id,v_paid);
    UPDATE public.payments SET status='POSTED' WHERE id=v_payment_id AND company_id=p_company_id;
  END IF;

  IF v_paid>0 THEN
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_journal_id,v_cash_account,'Receipt against '||v_invoice_number,v_paid,0);
  END IF;
  IF v_due>0 THEN
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_journal_id,v_ar_account,'Receivable '||v_invoice_number,v_due,0);
  END IF;
  IF v_net_sales>0 THEN
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_journal_id,v_sales_account,'Sales '||v_invoice_number,0,v_net_sales);
  END IF;
  IF v_cgst>0 THEN
    IF v_cgst_account IS NULL THEN RAISE EXCEPTION 'CGST Payable account missing'; END IF;
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_journal_id,v_cgst_account,'CGST output',0,v_cgst);
  END IF;
  IF v_sgst>0 THEN
    IF v_sgst_account IS NULL THEN RAISE EXCEPTION 'SGST Payable account missing'; END IF;
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_journal_id,v_sgst_account,'SGST output',0,v_sgst);
  END IF;
  IF v_igst>0 THEN
    IF v_igst_account IS NULL THEN RAISE EXCEPTION 'IGST Payable account missing'; END IF;
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_journal_id,v_igst_account,'IGST output',0,v_igst);
  END IF;
  IF v_cogs>0 THEN
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES
      (p_company_id,v_journal_id,v_cogs_account,'Cost of goods sold '||v_invoice_number,v_cogs,0),
      (p_company_id,v_journal_id,v_inventory_account,'Inventory issued '||v_invoice_number,0,v_cogs);
  END IF;
  UPDATE public.journal_entries SET status='POSTED' WHERE id=v_journal_id AND company_id=p_company_id;

  RETURN jsonb_build_object(
    'sale_id',p_sale_id,'invoice_number',v_invoice_number,'status','POSTED',
    'total_paise',v_sale.total_paise,'paid_paise',v_paid,'due_paise',v_due,
    'journal_entry_id',v_journal_id,'payment_id',v_payment_id
  );
END;
$function$


REVOKE ALL ON FUNCTION public.save_sale_draft(uuid,uuid,uuid,date,date,text,text,text,text,text,bigint,text,jsonb) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.post_sale_invoice(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_sale_draft(uuid,uuid,uuid,date,date,text,text,text,text,text,bigint,text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.post_sale_invoice(uuid,uuid) TO authenticated;
COMMIT;
