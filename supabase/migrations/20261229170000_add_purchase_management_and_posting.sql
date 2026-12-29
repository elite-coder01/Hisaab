BEGIN;

ALTER TABLE public.purchases
  ADD COLUMN IF NOT EXISTS supplier_invoice_number text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS tax_mode text NOT NULL DEFAULT 'NON_GST',
  ADD COLUMN IF NOT EXISTS supply_type text NOT NULL DEFAULT 'INTRA',
  ADD COLUMN IF NOT EXISTS place_of_supply_state_code text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS payment_mode text NOT NULL DEFAULT 'CREDIT',
  ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'CASH',
  ADD COLUMN IF NOT EXISTS paid_paise bigint NOT NULL DEFAULT 0;

ALTER TABLE public.purchase_items
  ADD COLUMN IF NOT EXISTS tax_rate_bps integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_type text NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS hsn_code text NOT NULL DEFAULT '';

DO $
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.purchases'::regclass AND conname='purchases_tax_mode_check') THEN
    ALTER TABLE public.purchases ADD CONSTRAINT purchases_tax_mode_check CHECK (tax_mode IN ('GST','NON_GST'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.purchases'::regclass AND conname='purchases_supply_type_check') THEN
    ALTER TABLE public.purchases ADD CONSTRAINT purchases_supply_type_check CHECK (supply_type IN ('INTRA','INTER'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.purchases'::regclass AND conname='purchases_payment_mode_check') THEN
    ALTER TABLE public.purchases ADD CONSTRAINT purchases_payment_mode_check CHECK (payment_mode IN ('CASH','CREDIT','PARTIAL'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.purchases'::regclass AND conname='purchases_payment_method_check') THEN
    ALTER TABLE public.purchases ADD CONSTRAINT purchases_payment_method_check CHECK (payment_method IN ('CASH','UPI','BANK','CHEQUE','OTHER'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.purchases'::regclass AND conname='purchases_paid_nonnegative_check') THEN
    ALTER TABLE public.purchases ADD CONSTRAINT purchases_paid_nonnegative_check CHECK (paid_paise >= 0 AND paid_paise <= total_paise);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.purchase_items'::regclass AND conname='purchase_items_tax_rate_check') THEN
    ALTER TABLE public.purchase_items ADD CONSTRAINT purchase_items_tax_rate_check CHECK (tax_rate_bps BETWEEN 0 AND 2800);
  END IF;
END;
$;

CREATE UNIQUE INDEX IF NOT EXISTS purchases_supplier_invoice_number_uidx
  ON public.purchases(company_id,supplier_id,supplier_invoice_number)
  WHERE supplier_invoice_number <> '';

INSERT INTO public.accounts(company_id,code,name,account_type,is_system)
SELECT c.id,x.code,x.name,x.account_type,true
FROM public.companies c
CROSS JOIN (VALUES
  ('1300','Input CGST','ASSET'),
  ('1310','Input SGST','ASSET'),
  ('1320','Input IGST','ASSET')
) x(code,name,account_type)
ON CONFLICT(company_id,code) DO NOTHING;

CREATE OR REPLACE FUNCTION private.initialize_company()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_fy text;
begin
  insert into public.company_members(company_id, user_id, role, status)
  values (new.id, new.owner_user_id, 'OWNER', 'ACTIVE');

  insert into public.company_settings(company_id, legal_name)
  values (new.id, new.name);

  insert into public.warehouses(company_id, name, is_default)
  values (new.id, 'Main Warehouse', true);

  insert into public.accounts(company_id, code, name, account_type, is_system) values
    (new.id, '1000', 'Cash', 'ASSET', true),
    (new.id, '1010', 'Bank', 'ASSET', true),
    (new.id, '1100', 'Accounts Receivable', 'ASSET', true),
    (new.id, '1200', 'Inventory', 'ASSET', true),
    (new.id, '2000', 'Accounts Payable', 'LIABILITY', true),
    (new.id, '3000', 'Owner Capital', 'EQUITY', true),
    (new.id, '4000', 'Sales', 'INCOME', true),
    (new.id, '4100', 'Other Income', 'INCOME', true),
    (new.id, '5000', 'Purchases', 'EXPENSE', true),
    (new.id, '5100', 'Operating Expenses', 'EXPENSE', true);

  insert into public.accounts(company_id,code,name,account_type,is_system) values (new.id,'5200','Cost of Goods Sold','EXPENSE',true);
  insert into public.accounts(company_id,code,name,account_type,is_system) values
    (new.id,'1300','Input CGST','ASSET',true),
    (new.id,'1310','Input SGST','ASSET',true),
    (new.id,'1320','Input IGST','ASSET',true);
  v_fy := case when extract(month from current_date) >= new.financial_year_start_month
    then extract(year from current_date)::int::text || '-' || (extract(year from current_date)::int + 1)::text
    else (extract(year from current_date)::int - 1)::text || '-' || extract(year from current_date)::int::text
  end;

  insert into public.document_sequences(company_id, document_type, financial_year, prefix, next_number) values
    (new.id, 'SALE', v_fy, 'INV', 1),
    (new.id, 'PURCHASE', v_fy, 'PUR', 1),
    (new.id, 'RECEIPT', v_fy, 'REC', 1),
    (new.id, 'PAYMENT', v_fy, 'PAY', 1),
    (new.id, 'EXPENSE', v_fy, 'EXP', 1);

  return new;
end;
$function$


CREATE OR REPLACE FUNCTION private.save_purchase_draft_impl(p_company_id uuid, p_purchase_id uuid, p_supplier_id uuid, p_bill_date date, p_due_date date, p_supplier_invoice_number text, p_tax_mode text, p_supply_type text, p_place_of_supply_state_code text, p_payment_mode text, p_payment_method text, p_paid_paise bigint, p_notes text, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid:=auth.uid();
  v_id uuid:=coalesce(p_purchase_id,gen_random_uuid());
  v_line jsonb; v_product uuid; v_description text; v_qty numeric;
  v_cost bigint; v_discount bigint; v_rate integer; v_tax bigint;
  v_base bigint; v_line_total bigint; v_subtotal bigint:=0;
  v_discount_total bigint:=0; v_tax_total bigint:=0; v_count integer:=0;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT private.has_company_role(p_company_id,ARRAY['OWNER','MANAGER']) THEN
    RAISE EXCEPTION 'Only an owner or manager can create purchase bills';
  END IF;
  IF p_tax_mode IS NULL OR p_tax_mode NOT IN ('GST','NON_GST')
    OR p_supply_type IS NULL OR p_supply_type NOT IN ('INTRA','INTER') THEN
    RAISE EXCEPTION 'Invalid tax configuration';
  END IF;
  IF p_payment_mode IS NULL OR p_payment_mode NOT IN ('CASH','CREDIT','PARTIAL')
    OR p_payment_method IS NULL OR p_payment_method NOT IN ('CASH','UPI','BANK','CHEQUE','OTHER') THEN
    RAISE EXCEPTION 'Invalid payment configuration';
  END IF;
  IF p_tax_mode='GST' AND coalesce(p_place_of_supply_state_code,'') !~ '^[0-9]{2}$' THEN
    RAISE EXCEPTION 'Enter a valid 2-digit place-of-supply state code';
  END IF;
  IF p_supplier_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.suppliers s WHERE s.company_id=p_company_id AND s.id=p_supplier_id AND s.deleted_at IS NULL
  ) THEN RAISE EXCEPTION 'Select a valid active supplier'; END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines)<>'array' OR jsonb_array_length(p_lines)=0 OR jsonb_array_length(p_lines)>100 THEN
    RAISE EXCEPTION 'A purchase bill must contain between 1 and 100 items';
  END IF;

  INSERT INTO public.purchases(
    id,company_id,bill_number,supplier_id,bill_date,due_date,status,
    subtotal_paise,discount_paise,tax_paise,total_paise,notes,version,
    created_by,updated_by,supplier_invoice_number,tax_mode,supply_type,
    place_of_supply_state_code,payment_mode,payment_method,paid_paise
  ) VALUES(
    v_id,p_company_id,'DRAFT-'||replace(v_id::text,'-',''),p_supplier_id,
    coalesce(p_bill_date,current_date),p_due_date,'DRAFT',0,0,0,0,
    coalesce(p_notes,''),1,v_user,v_user,coalesce(btrim(p_supplier_invoice_number),''),
    p_tax_mode,p_supply_type,coalesce(p_place_of_supply_state_code,''),
    p_payment_mode,p_payment_method,0
  )
  ON CONFLICT(id) DO UPDATE SET
    supplier_id=excluded.supplier_id,bill_date=excluded.bill_date,due_date=excluded.due_date,
    notes=excluded.notes,updated_by=v_user,updated_at=now(),version=public.purchases.version+1,
    supplier_invoice_number=excluded.supplier_invoice_number,tax_mode=excluded.tax_mode,
    supply_type=excluded.supply_type,place_of_supply_state_code=excluded.place_of_supply_state_code,
    payment_mode=excluded.payment_mode,payment_method=excluded.payment_method
  WHERE public.purchases.company_id=p_company_id AND public.purchases.status='DRAFT';
  IF NOT FOUND THEN RAISE EXCEPTION 'Draft not found, already posted, or not editable'; END IF;

  DELETE FROM public.purchase_items WHERE company_id=p_company_id AND purchase_id=v_id;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    v_count:=v_count+1;
    v_product:=nullif(v_line->>'product_id','')::uuid;
    v_description:=btrim(coalesce(v_line->>'description',''));
    v_qty:=(v_line->>'quantity')::numeric;
    v_cost:=(v_line->>'unit_cost_paise')::bigint;
    v_discount:=coalesce(nullif(v_line->>'discount_paise','')::bigint,0);
    v_rate:=CASE WHEN p_tax_mode='GST' THEN coalesce(nullif(v_line->>'tax_rate_bps','')::integer,0) ELSE 0 END;
    IF v_qty IS NULL OR v_qty<=0 OR v_qty::text IN ('NaN','Infinity','-Infinity') OR v_qty>999999999 OR v_qty<>round(v_qty,3) THEN
      RAISE EXCEPTION 'Invalid quantity on purchase line %',v_count;
    END IF;
    IF v_cost IS NULL OR v_cost<0 OR v_discount<0 OR v_rate NOT IN (0,500,1200,1800,2800) THEN
      RAISE EXCEPTION 'Invalid cost, discount or tax rate on purchase line %',v_count;
    END IF;
    IF v_product IS NOT NULL THEN
      SELECT p.name INTO v_description FROM public.products p
      WHERE p.company_id=p_company_id AND p.id=v_product AND p.deleted_at IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION 'Product on line % not found or archived',v_count; END IF;
    END IF;
    IF v_description='' THEN RAISE EXCEPTION 'Description is required on purchase line %',v_count; END IF;
    v_base:=round(v_qty*v_cost)::bigint;
    IF v_discount>v_base THEN RAISE EXCEPTION 'Discount exceeds line amount on line %',v_count; END IF;
    v_tax:=round((v_base-v_discount)*v_rate/10000.0)::bigint;
    v_line_total:=v_base-v_discount+v_tax;
    INSERT INTO public.purchase_items(
      company_id,purchase_id,product_id,description,quantity,unit_cost_paise,
      discount_paise,tax_paise,line_total_paise,tax_rate_bps,tax_type,hsn_code
    ) VALUES(
      p_company_id,v_id,v_product,v_description,v_qty,v_cost,v_discount,v_tax,v_line_total,
      v_rate,CASE WHEN p_tax_mode='NON_GST' OR v_rate=0 THEN 'NONE'
        WHEN p_supply_type='INTER' THEN 'IGST' ELSE 'CGST_SGST' END,
      coalesce(v_line->>'hsn_code','')
    );
    v_subtotal:=v_subtotal+v_base; v_discount_total:=v_discount_total+v_discount; v_tax_total:=v_tax_total+v_tax;
  END LOOP;

  UPDATE public.purchases SET
    subtotal_paise=v_subtotal,discount_paise=v_discount_total,tax_paise=v_tax_total,
    total_paise=v_subtotal-v_discount_total+v_tax_total,
    paid_paise=CASE WHEN p_payment_mode='CASH' THEN v_subtotal-v_discount_total+v_tax_total
      WHEN p_payment_mode='CREDIT' THEN 0 ELSE coalesce(p_paid_paise,0) END,
    updated_at=now(),updated_by=v_user
  WHERE id=v_id AND company_id=p_company_id AND status='DRAFT';

  IF p_payment_mode='CASH' AND coalesce(p_paid_paise,0) NOT IN (0,v_subtotal-v_discount_total+v_tax_total) THEN
    RAISE EXCEPTION 'Cash purchase is paid in full; do not pass a partial amount';
  END IF;
  IF p_payment_mode='CREDIT' AND coalesce(p_paid_paise,0)<>0 THEN
    RAISE EXCEPTION 'Credit purchase cannot have an advance amount';
  END IF;
  IF p_payment_mode='PARTIAL' AND (coalesce(p_paid_paise,0)<=0 OR p_paid_paise>=v_subtotal-v_discount_total+v_tax_total) THEN
    RAISE EXCEPTION 'Partial payment must be greater than zero and less than bill total';
  END IF;
  RETURN v_id;
END;
$function$


CREATE OR REPLACE FUNCTION private.post_purchase_bill_impl(p_company_id uuid, p_purchase_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid:=auth.uid();
  v_purchase public.purchases%rowtype;
  v_fy text; v_fy_start smallint; v_seq record; v_bill_number text;
  v_cash_account uuid; v_bank_account uuid; v_ap_account uuid;
  v_inventory_account uuid; v_purchase_account uuid;
  v_cgst_account uuid; v_sgst_account uuid; v_igst_account uuid;
  v_payment_id uuid; v_payment_number text; v_journal_id uuid:=gen_random_uuid();
  v_paid bigint; v_due bigint; v_inventory_total bigint:=0; v_expense_total bigint:=0;
  v_cgst bigint:=0; v_sgst bigint:=0; v_igst bigint:=0;
  v_item record; v_warehouse uuid; v_unit_cost bigint;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT private.has_company_role(p_company_id,ARRAY['OWNER','MANAGER']) THEN
    RAISE EXCEPTION 'Only an owner or manager can post purchase bills';
  END IF;
  SELECT * INTO v_purchase FROM public.purchases
  WHERE company_id=p_company_id AND id=p_purchase_id FOR UPDATE;
  IF NOT FOUND OR v_purchase.status<>'DRAFT' THEN
    RAISE EXCEPTION 'Only an existing draft purchase can be posted';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.purchase_items WHERE company_id=p_company_id AND purchase_id=p_purchase_id) THEN
    RAISE EXCEPTION 'Purchase bill has no line items';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.suppliers WHERE company_id=p_company_id AND id=v_purchase.supplier_id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Supplier is missing or archived';
  END IF;
  SELECT financial_year_start_month INTO v_fy_start FROM public.companies WHERE id=p_company_id;
  v_fy:=CASE WHEN extract(month FROM v_purchase.bill_date)>=v_fy_start
    THEN extract(year FROM v_purchase.bill_date)::int::text||'-'||(extract(year FROM v_purchase.bill_date)::int+1)::text
    ELSE (extract(year FROM v_purchase.bill_date)::int-1)::text||'-'||extract(year FROM v_purchase.bill_date)::int::text END;

  UPDATE public.document_sequences SET next_number=next_number+1
  WHERE company_id=p_company_id AND document_type='PURCHASE' AND financial_year=v_fy
  RETURNING prefix,(next_number-1) AS allocated_number INTO v_seq;
  IF NOT FOUND THEN
    INSERT INTO public.document_sequences(company_id,document_type,financial_year,prefix,next_number)
    VALUES(p_company_id,'PURCHASE',v_fy,'PUR',2)
    RETURNING prefix,1::bigint AS allocated_number INTO v_seq;
  END IF;
  v_bill_number:=v_seq.prefix||'/'||v_fy||'/'||lpad(v_seq.allocated_number::text,5,'0');

  SELECT id INTO v_cash_account FROM public.accounts WHERE company_id=p_company_id AND code='1000' AND is_active;
  SELECT id INTO v_bank_account FROM public.accounts WHERE company_id=p_company_id AND code='1010' AND is_active;
  SELECT id INTO v_ap_account FROM public.accounts WHERE company_id=p_company_id AND code='2000' AND is_active;
  SELECT id INTO v_inventory_account FROM public.accounts WHERE company_id=p_company_id AND code='1200' AND is_active;
  SELECT id INTO v_purchase_account FROM public.accounts WHERE company_id=p_company_id AND code='5000' AND is_active;
  SELECT id INTO v_cgst_account FROM public.accounts WHERE company_id=p_company_id AND code='1300' AND is_active;
  SELECT id INTO v_sgst_account FROM public.accounts WHERE company_id=p_company_id AND code='1310' AND is_active;
  SELECT id INTO v_igst_account FROM public.accounts WHERE company_id=p_company_id AND code='1320' AND is_active;
  IF v_cash_account IS NULL OR v_bank_account IS NULL OR v_ap_account IS NULL
    OR v_inventory_account IS NULL OR v_purchase_account IS NULL THEN
    RAISE EXCEPTION 'Required system accounts are missing. Check chart of accounts';
  END IF;
  SELECT id INTO v_warehouse FROM public.warehouses
  WHERE company_id=p_company_id ORDER BY is_default DESC,created_at LIMIT 1;
  IF v_warehouse IS NULL THEN RAISE EXCEPTION 'Default warehouse is missing'; END IF;

  FOR v_item IN
    SELECT pi.*,p.track_inventory FROM public.purchase_items pi
    LEFT JOIN public.products p ON p.company_id=pi.company_id AND p.id=pi.product_id
    WHERE pi.company_id=p_company_id AND pi.purchase_id=p_purchase_id
  LOOP
    IF v_item.product_id IS NOT NULL AND coalesce(v_item.track_inventory,false) THEN
      v_inventory_total:=v_inventory_total+round(v_item.quantity*v_item.unit_cost_paise)::bigint-v_item.discount_paise;
      v_unit_cost:=round((v_item.quantity*v_item.unit_cost_paise-v_item.discount_paise)/v_item.quantity)::bigint;
      INSERT INTO public.stock_movements(
        company_id,product_id,warehouse_id,movement_type,quantity_delta,
        unit_cost_paise,reference_type,reference_id,reason,created_by
      ) VALUES(
        p_company_id,v_item.product_id,v_warehouse,'PURCHASE',v_item.quantity,
        v_unit_cost,'PURCHASE',p_purchase_id,'Purchase bill '||v_bill_number,v_user
      );
    ELSE
      v_expense_total:=v_expense_total+round(v_item.quantity*v_item.unit_cost_paise)::bigint-v_item.discount_paise;
    END IF;
    IF v_item.tax_type='IGST' THEN v_igst:=v_igst+v_item.tax_paise;
    ELSIF v_item.tax_type='CGST_SGST' THEN
      v_cgst:=v_cgst+(v_item.tax_paise/2);
      v_sgst:=v_sgst+(v_item.tax_paise-v_item.tax_paise/2);
    END IF;
  END LOOP;

  v_paid:=v_purchase.paid_paise;
  v_due:=v_purchase.total_paise-v_paid;
  UPDATE public.purchases SET bill_number=v_bill_number,status='POSTED',
    updated_by=v_user,updated_at=now(),version=version+1
  WHERE id=p_purchase_id AND company_id=p_company_id AND status='DRAFT';

  INSERT INTO public.journal_entries(
    id,company_id,entry_number,entry_date,memo,source_type,source_id,status,created_by
  ) VALUES(
    v_journal_id,p_company_id,'PUR-'||v_bill_number,v_purchase.bill_date,
    'Purchase bill '||v_bill_number,'PURCHASE',p_purchase_id,'DRAFT',v_user
  );
  IF v_inventory_total>0 THEN
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_journal_id,v_inventory_account,'Inventory received '||v_bill_number,v_inventory_total,0);
  END IF;
  IF v_expense_total>0 THEN
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_journal_id,v_purchase_account,'Non-stock purchases '||v_bill_number,v_expense_total,0);
  END IF;
  IF v_cgst>0 THEN
    IF v_cgst_account IS NULL THEN RAISE EXCEPTION 'Input CGST account missing'; END IF;
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_journal_id,v_cgst_account,'Input CGST',v_cgst,0);
  END IF;
  IF v_sgst>0 THEN
    IF v_sgst_account IS NULL THEN RAISE EXCEPTION 'Input SGST account missing'; END IF;
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_journal_id,v_sgst_account,'Input SGST',v_sgst,0);
  END IF;
  IF v_igst>0 THEN
    IF v_igst_account IS NULL THEN RAISE EXCEPTION 'Input IGST account missing'; END IF;
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_journal_id,v_igst_account,'Input IGST',v_igst,0);
  END IF;

  IF v_paid>0 THEN
    v_payment_id:=gen_random_uuid();
    UPDATE public.document_sequences SET next_number=next_number+1
    WHERE company_id=p_company_id AND document_type='PAYMENT' AND financial_year=v_fy
    RETURNING prefix,(next_number-1) AS allocated_number INTO v_seq;
    IF NOT FOUND THEN
      INSERT INTO public.document_sequences(company_id,document_type,financial_year,prefix,next_number)
      VALUES(p_company_id,'PAYMENT',v_fy,'PAY',2)
      RETURNING prefix,1::bigint AS allocated_number INTO v_seq;
    END IF;
    v_payment_number:=v_seq.prefix||'/'||v_fy||'/'||lpad(v_seq.allocated_number::text,5,'0');
    IF v_purchase.payment_method='CASH' THEN
      v_bank_account:=v_cash_account;
    END IF;
    INSERT INTO public.payments(
      id,company_id,document_number,transaction_type,supplier_id,account_id,
      transaction_date,amount_paise,method,reference,notes,status,created_by
    ) VALUES(
      v_payment_id,p_company_id,v_payment_number,'PAYMENT',v_purchase.supplier_id,
      v_bank_account,v_purchase.bill_date,v_paid,v_purchase.payment_method,v_bill_number,
      'Payment against purchase bill '||v_bill_number,'DRAFT',v_user
    );
    INSERT INTO public.payment_allocations(company_id,payment_id,purchase_id,amount_paise)
    VALUES(p_company_id,v_payment_id,p_purchase_id,v_paid);
    UPDATE public.payments SET status='POSTED' WHERE id=v_payment_id AND company_id=p_company_id;
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_journal_id,v_bank_account,'Supplier payment '||v_payment_number,0,v_paid);
  END IF;

  IF v_due>0 THEN
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_journal_id,v_ap_account,'Supplier payable '||v_bill_number,0,v_due);
  END IF;
  UPDATE public.journal_entries SET status='POSTED' WHERE id=v_journal_id AND company_id=p_company_id;
  RETURN jsonb_build_object(
    'purchase_id',p_purchase_id,'bill_number',v_bill_number,'status','POSTED',
    'total_paise',v_purchase.total_paise,'paid_paise',v_paid,'due_paise',v_due,
    'journal_entry_id',v_journal_id,'payment_id',v_payment_id
  );
END;
$function$


CREATE OR REPLACE FUNCTION public.save_purchase_draft(p_company_id uuid, p_purchase_id uuid, p_supplier_id uuid, p_bill_date date, p_due_date date, p_supplier_invoice_number text, p_tax_mode text, p_supply_type text, p_place_of_supply_state_code text, p_payment_mode text, p_payment_method text, p_paid_paise bigint, p_notes text, p_lines jsonb)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  SELECT private.save_purchase_draft_impl(
    p_company_id,p_purchase_id,p_supplier_id,p_bill_date,p_due_date,p_supplier_invoice_number,
    p_tax_mode,p_supply_type,p_place_of_supply_state_code,p_payment_mode,p_payment_method,
    p_paid_paise,p_notes,p_lines
  );
$function$


CREATE OR REPLACE FUNCTION public.post_purchase_bill(p_company_id uuid, p_purchase_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  SELECT private.post_purchase_bill_impl(p_company_id,p_purchase_id);
$function$


REVOKE ALL ON FUNCTION private.save_purchase_draft_impl(uuid,uuid,uuid,date,date,text,text,text,text,text,text,bigint,text,jsonb) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION private.post_purchase_bill_impl(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.save_purchase_draft_impl(uuid,uuid,uuid,date,date,text,text,text,text,text,text,bigint,text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION private.post_purchase_bill_impl(uuid,uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.save_purchase_draft(uuid,uuid,uuid,date,date,text,text,text,text,text,text,bigint,text,jsonb) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.post_purchase_bill(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_purchase_draft(uuid,uuid,uuid,date,date,text,text,text,text,text,text,bigint,text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.post_purchase_bill(uuid,uuid) TO authenticated;

COMMIT;