BEGIN;

CREATE OR REPLACE FUNCTION private.prevent_posted_financial_document()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_allocated bigint;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.status<>'DRAFT' THEN
      RAISE EXCEPTION 'Financial documents must be created as drafts before posting';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status IN ('POSTED','VOID') THEN
    IF TG_OP='UPDATE' AND TG_TABLE_NAME='sales' THEN
      SELECT coalesce(sum(amount_paise),0) INTO v_allocated
      FROM public.payment_allocations WHERE company_id=OLD.company_id AND sale_id=OLD.id;
      IF (to_jsonb(NEW)-ARRAY['paid_paise','updated_at','updated_by','version'])
          =(to_jsonb(OLD)-ARRAY['paid_paise','updated_at','updated_by','version'])
        AND NEW.paid_paise>=OLD.paid_paise AND NEW.paid_paise=v_allocated THEN
        RETURN NEW;
      END IF;
    ELSIF TG_OP='UPDATE' AND TG_TABLE_NAME='purchases' THEN
      SELECT coalesce(sum(amount_paise),0) INTO v_allocated
      FROM public.payment_allocations WHERE company_id=OLD.company_id AND purchase_id=OLD.id;
      IF (to_jsonb(NEW)-ARRAY['paid_paise','updated_at','updated_by','version'])
          =(to_jsonb(OLD)-ARRAY['paid_paise','updated_at','updated_by','version'])
        AND NEW.paid_paise>=OLD.paid_paise AND NEW.paid_paise=v_allocated THEN
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'Posted or void financial documents are immutable; use a reversal';
  END IF;

  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$


CREATE OR REPLACE FUNCTION private.post_payment_transaction_impl(p_company_id uuid, p_transaction_type text, p_party_id uuid, p_document_id uuid, p_amount_paise bigint, p_method text, p_transaction_date date, p_reference text, p_notes text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid:=auth.uid(); v_doc_total bigint; v_doc_paid bigint; v_doc_party uuid;
  v_doc_status text; v_remaining bigint; v_fy_start smallint; v_fy text;
  v_seq record; v_doc_number text; v_payment_id uuid:=gen_random_uuid();
  v_journal_id uuid:=gen_random_uuid(); v_party_name text;
  v_cash_bank_account uuid; v_control_account uuid; v_payment_type text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT private.has_company_role(p_company_id,ARRAY['OWNER','MANAGER','STAFF']) THEN
    RAISE EXCEPTION 'You do not have permission to record payments';
  END IF;
  IF p_transaction_type NOT IN ('RECEIPT','PAYMENT') THEN RAISE EXCEPTION 'Invalid transaction type'; END IF;
  IF p_method NOT IN ('CASH','UPI','BANK','CHEQUE','OTHER') THEN RAISE EXCEPTION 'Invalid payment method'; END IF;
  IF p_amount_paise IS NULL OR p_amount_paise<=0 THEN RAISE EXCEPTION 'Payment amount must be greater than zero'; END IF;
  IF p_document_id IS NULL OR p_party_id IS NULL THEN RAISE EXCEPTION 'Select a party and an invoice'; END IF;

  IF p_transaction_type='RECEIPT' THEN
    SELECT total_paise,customer_id,status INTO v_doc_total,v_doc_party,v_doc_status
    FROM public.sales WHERE company_id=p_company_id AND id=p_document_id FOR UPDATE;
    IF NOT FOUND OR v_doc_status<>'POSTED' THEN RAISE EXCEPTION 'Posted sales invoice not found'; END IF;
    IF v_doc_party IS DISTINCT FROM p_party_id THEN RAISE EXCEPTION 'Selected customer does not match this invoice'; END IF;
    SELECT coalesce(sum(amount_paise),0) INTO v_doc_paid FROM public.payment_allocations
      WHERE company_id=p_company_id AND sale_id=p_document_id;
    SELECT name INTO v_party_name FROM public.customers
      WHERE company_id=p_company_id AND id=p_party_id AND deleted_at IS NULL;
    SELECT id INTO v_control_account FROM public.accounts
      WHERE company_id=p_company_id AND code='1100' AND is_active;
    v_payment_type:='RECEIPT';
  ELSE
    SELECT total_paise,supplier_id,status INTO v_doc_total,v_doc_party,v_doc_status
    FROM public.purchases WHERE company_id=p_company_id AND id=p_document_id FOR UPDATE;
    IF NOT FOUND OR v_doc_status<>'POSTED' THEN RAISE EXCEPTION 'Posted purchase bill not found'; END IF;
    IF v_doc_party IS DISTINCT FROM p_party_id THEN RAISE EXCEPTION 'Selected supplier does not match this bill'; END IF;
    SELECT coalesce(sum(amount_paise),0) INTO v_doc_paid FROM public.payment_allocations
      WHERE company_id=p_company_id AND purchase_id=p_document_id;
    SELECT name INTO v_party_name FROM public.suppliers
      WHERE company_id=p_company_id AND id=p_party_id AND deleted_at IS NULL;
    SELECT id INTO v_control_account FROM public.accounts
      WHERE company_id=p_company_id AND code='2000' AND is_active;
    v_payment_type:='PAYMENT';
  END IF;
  IF v_party_name IS NULL THEN RAISE EXCEPTION 'Customer or supplier not found or archived'; END IF;
  v_remaining:=v_doc_total-v_doc_paid;
  IF v_remaining<=0 THEN RAISE EXCEPTION 'This invoice is already fully settled'; END IF;
  IF p_amount_paise>v_remaining THEN RAISE EXCEPTION 'Payment exceeds outstanding balance of % paise',v_remaining; END IF;
  IF v_control_account IS NULL THEN RAISE EXCEPTION 'Receivable/payable control account is missing'; END IF;

  SELECT id INTO v_cash_bank_account FROM public.accounts
  WHERE company_id=p_company_id AND code=CASE WHEN p_method='CASH' THEN '1000' ELSE '1010' END AND is_active;
  IF v_cash_bank_account IS NULL THEN RAISE EXCEPTION 'Cash/Bank account is missing'; END IF;

  SELECT financial_year_start_month INTO v_fy_start FROM public.companies WHERE id=p_company_id;
  v_fy:=CASE WHEN extract(month FROM coalesce(p_transaction_date,current_date))>=v_fy_start
    THEN extract(year FROM coalesce(p_transaction_date,current_date))::int::text||'-'||(extract(year FROM coalesce(p_transaction_date,current_date))::int+1)::text
    ELSE (extract(year FROM coalesce(p_transaction_date,current_date))::int-1)::text||'-'||extract(year FROM coalesce(p_transaction_date,current_date))::int::text END;
  UPDATE public.document_sequences SET next_number=next_number+1
  WHERE company_id=p_company_id AND document_type=v_payment_type AND financial_year=v_fy
  RETURNING prefix,(next_number-1) AS allocated_number INTO v_seq;
  IF NOT FOUND THEN
    INSERT INTO public.document_sequences(company_id,document_type,financial_year,prefix,next_number)
    VALUES(p_company_id,v_payment_type,v_fy,CASE WHEN v_payment_type='RECEIPT' THEN 'REC' ELSE 'PAY' END,2)
    RETURNING prefix,1::bigint AS allocated_number INTO v_seq;
  END IF;
  v_doc_number:=v_seq.prefix||'/'||v_fy||'/'||lpad(v_seq.allocated_number::text,5,'0');

  INSERT INTO public.payments(
    id,company_id,document_number,transaction_type,customer_id,supplier_id,account_id,
    transaction_date,amount_paise,method,reference,notes,status,created_by
  ) VALUES(v_payment_id,p_company_id,v_doc_number,v_payment_type,
    CASE WHEN v_payment_type='RECEIPT' THEN p_party_id ELSE NULL END,
    CASE WHEN v_payment_type='PAYMENT' THEN p_party_id ELSE NULL END,
    v_cash_bank_account,coalesce(p_transaction_date,current_date),p_amount_paise,p_method,
    coalesce(p_reference,''),coalesce(p_notes,''),'DRAFT',v_user);

  INSERT INTO public.payment_allocations(company_id,payment_id,sale_id,purchase_id,amount_paise)
  VALUES(p_company_id,v_payment_id,
    CASE WHEN v_payment_type='RECEIPT' THEN p_document_id ELSE NULL END,
    CASE WHEN v_payment_type='PAYMENT' THEN p_document_id ELSE NULL END,p_amount_paise);

  IF v_payment_type='RECEIPT' THEN
    UPDATE public.sales SET paid_paise=v_doc_paid+p_amount_paise,updated_at=now(),
      updated_by=v_user,version=version+1
    WHERE company_id=p_company_id AND id=p_document_id AND status='POSTED';
  ELSE
    UPDATE public.purchases SET paid_paise=v_doc_paid+p_amount_paise,updated_at=now(),
      updated_by=v_user,version=version+1
    WHERE company_id=p_company_id AND id=p_document_id AND status='POSTED';
  END IF;

  UPDATE public.payments SET status='POSTED'
  WHERE company_id=p_company_id AND id=v_payment_id AND status='DRAFT';

  INSERT INTO public.journal_entries(
    id,company_id,entry_number,entry_date,memo,source_type,source_id,status,created_by
  ) VALUES(v_journal_id,p_company_id,v_payment_type||'-'||v_doc_number,
    coalesce(p_transaction_date,current_date),
    CASE WHEN v_payment_type='RECEIPT' THEN 'Customer receipt from ' ELSE 'Supplier payment to ' END||v_party_name,
    'PAYMENT',v_payment_id,'DRAFT',v_user);
  IF v_payment_type='RECEIPT' THEN
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES
      (p_company_id,v_journal_id,v_cash_bank_account,'Receipt '||v_doc_number,p_amount_paise,0),
      (p_company_id,v_journal_id,v_control_account,'Receivable settled '||v_doc_number,0,p_amount_paise);
  ELSE
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES
      (p_company_id,v_journal_id,v_control_account,'Payable settled '||v_doc_number,p_amount_paise,0),
      (p_company_id,v_journal_id,v_cash_bank_account,'Payment '||v_doc_number,0,p_amount_paise);
  END IF;
  UPDATE public.journal_entries SET status='POSTED'
  WHERE company_id=p_company_id AND id=v_journal_id;
  RETURN jsonb_build_object('payment_id',v_payment_id,'document_number',v_doc_number,
    'transaction_type',v_payment_type,'party_name',v_party_name,'amount_paise',p_amount_paise,
    'remaining_paise',v_remaining-p_amount_paise,'journal_entry_id',v_journal_id,'status','POSTED');
END;
$function$


CREATE OR REPLACE FUNCTION public.post_payment_transaction(p_company_id uuid, p_transaction_type text, p_party_id uuid, p_document_id uuid, p_amount_paise bigint, p_method text, p_transaction_date date, p_reference text, p_notes text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  SELECT private.post_payment_transaction_impl(
    p_company_id,p_transaction_type,p_party_id,p_document_id,p_amount_paise,
    p_method,p_transaction_date,p_reference,p_notes
  );
$function$


REVOKE ALL ON FUNCTION private.post_payment_transaction_impl(uuid,text,uuid,uuid,bigint,text,date,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.post_payment_transaction_impl(uuid,text,uuid,uuid,bigint,text,date,text,text) TO authenticated;

REVOKE ALL ON FUNCTION public.post_payment_transaction(uuid,text,uuid,uuid,bigint,text,date,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.post_payment_transaction(uuid,text,uuid,uuid,bigint,text,date,text,text) TO authenticated;

COMMIT;