BEGIN;

CREATE OR REPLACE FUNCTION private.save_expense_draft_impl(p_company_id uuid, p_expense_id uuid, p_expense_date date, p_expense_account_id uuid, p_paid_from_account_id uuid, p_amount_paise bigint, p_description text, p_notes text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid:=auth.uid();
  v_role text;
  v_id uuid:=coalesce(p_expense_id,gen_random_uuid());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT private.has_company_role(p_company_id,ARRAY['OWNER','MANAGER','STAFF']) THEN
    RAISE EXCEPTION 'You do not have permission to save expenses';
  END IF;
  IF p_amount_paise IS NULL OR p_amount_paise<=0 THEN RAISE EXCEPTION 'Amount must be greater than zero'; END IF;
  IF nullif(btrim(p_description),'') IS NULL OR length(btrim(p_description))>240 THEN
    RAISE EXCEPTION 'Enter an expense description (maximum 240 characters)';
  END IF;
  IF length(coalesce(p_notes,''))>2000 THEN RAISE EXCEPTION 'Notes are too long'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.accounts WHERE company_id=p_company_id
    AND id=p_expense_account_id AND account_type='EXPENSE' AND is_active AND code NOT IN ('5000','5200')) THEN
    RAISE EXCEPTION 'Select an active expense category';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.accounts WHERE company_id=p_company_id
    AND id=p_paid_from_account_id AND code IN ('1000','1010')
    AND account_type='ASSET' AND is_active) THEN
    RAISE EXCEPTION 'Select Cash or Bank as the payment account';
  END IF;

  IF p_expense_id IS NULL THEN
    INSERT INTO public.expenses(
      id,company_id,document_number,expense_date,expense_account_id,paid_from_account_id,
      amount_paise,description,notes,status,created_by
    ) VALUES(
      v_id,p_company_id,'DRAFT/'||v_id::text,coalesce(p_expense_date,current_date),
      p_expense_account_id,p_paid_from_account_id,p_amount_paise,btrim(p_description),
      coalesce(p_notes,''),'DRAFT',v_user
    );
  ELSE
    SELECT CASE WHEN created_by=v_user THEN 'OWNER' ELSE 'OTHER' END
      INTO v_role
    FROM public.expenses WHERE company_id=p_company_id AND id=p_expense_id
      AND status='DRAFT' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Draft expense not found'; END IF;
    IF v_role='OTHER' AND NOT private.has_company_role(p_company_id,ARRAY['OWNER','MANAGER']) THEN
      RAISE EXCEPTION 'You can only edit your own draft expenses';
    END IF;
    UPDATE public.expenses SET expense_date=coalesce(p_expense_date,current_date),
      expense_account_id=p_expense_account_id,paid_from_account_id=p_paid_from_account_id,
      amount_paise=p_amount_paise,description=btrim(p_description),notes=coalesce(p_notes,'')
    WHERE company_id=p_company_id AND id=p_expense_id AND status='DRAFT';
  END IF;

  RETURN jsonb_build_object('expense_id',v_id,'status','DRAFT');
END;
$function$
;

CREATE OR REPLACE FUNCTION private.post_expense_impl(p_company_id uuid, p_expense_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid:=auth.uid();
  v_expense record;
  v_fy_start smallint;
  v_fy text;
  v_seq record;
  v_doc_number text;
  v_journal_id uuid:=gen_random_uuid();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT private.has_company_role(p_company_id,ARRAY['OWNER','MANAGER','STAFF']) THEN
    RAISE EXCEPTION 'You do not have permission to post expenses';
  END IF;
  SELECT e.*,a.account_type AS expense_account_type,a.is_active AS expense_account_active,a.code AS expense_account_code,
         cash.account_type AS paid_account_type,cash.is_active AS paid_account_active,
         cash.code AS paid_account_code
  INTO v_expense
  FROM public.expenses e
  JOIN public.accounts a ON a.company_id=e.company_id AND a.id=e.expense_account_id
  JOIN public.accounts cash ON cash.company_id=e.company_id AND cash.id=e.paid_from_account_id
  WHERE e.company_id=p_company_id AND e.id=p_expense_id AND e.status='DRAFT'
  FOR UPDATE OF e;
  IF NOT FOUND THEN RAISE EXCEPTION 'Draft expense not found'; END IF;
  IF v_expense.created_by<>v_user
    AND NOT private.has_company_role(p_company_id,ARRAY['OWNER','MANAGER']) THEN
    RAISE EXCEPTION 'You can only post your own draft expenses';
  END IF;
  IF v_expense.amount_paise<=0 OR v_expense.expense_account_type<>'EXPENSE'
    OR NOT v_expense.expense_account_active OR v_expense.expense_account_code IN ('5000','5200') OR v_expense.paid_account_type<>'ASSET'
    OR NOT v_expense.paid_account_active OR v_expense.paid_account_code NOT IN ('1000','1010') THEN
    RAISE EXCEPTION 'Expense accounts or amount are invalid';
  END IF;

  SELECT financial_year_start_month INTO v_fy_start
  FROM public.companies WHERE id=p_company_id;
  v_fy:=CASE WHEN extract(month FROM v_expense.expense_date)>=v_fy_start
    THEN extract(year FROM v_expense.expense_date)::int::text||'-'||(extract(year FROM v_expense.expense_date)::int+1)::text
    ELSE (extract(year FROM v_expense.expense_date)::int-1)::text||'-'||extract(year FROM v_expense.expense_date)::int::text END;

  UPDATE public.document_sequences SET next_number=next_number+1
  WHERE company_id=p_company_id AND document_type='EXPENSE' AND financial_year=v_fy
  RETURNING prefix,(next_number-1) AS allocated_number INTO v_seq;
  IF NOT FOUND THEN
    INSERT INTO public.document_sequences(company_id,document_type,financial_year,prefix,next_number)
    VALUES(p_company_id,'EXPENSE',v_fy,'EXP',2)
    RETURNING prefix,1::bigint AS allocated_number INTO v_seq;
  END IF;
  v_doc_number:=v_seq.prefix||'/'||v_fy||'/'||lpad(v_seq.allocated_number::text,5,'0');

  UPDATE public.expenses SET document_number=v_doc_number,status='POSTED'
  WHERE company_id=p_company_id AND id=p_expense_id AND status='DRAFT';

  INSERT INTO public.journal_entries(
    id,company_id,entry_number,entry_date,memo,source_type,source_id,status,created_by
  ) VALUES(
    v_journal_id,p_company_id,'JE/'||v_doc_number,v_expense.expense_date,
    v_expense.description,'EXPENSE',p_expense_id,'DRAFT',v_user
  );
  INSERT INTO public.journal_lines(
    company_id,journal_entry_id,account_id,description,debit_paise,credit_paise
  ) VALUES
    (p_company_id,v_journal_id,v_expense.expense_account_id,v_expense.description,v_expense.amount_paise,0),
    (p_company_id,v_journal_id,v_expense.paid_from_account_id,'Paid for '||v_expense.description,0,v_expense.amount_paise);
  UPDATE public.journal_entries SET status='POSTED'
  WHERE company_id=p_company_id AND id=v_journal_id;

  RETURN jsonb_build_object('expense_id',p_expense_id,'document_number',v_doc_number,
    'amount_paise',v_expense.amount_paise,'journal_entry_id',v_journal_id,'status','POSTED');
END;
$function$
;

CREATE OR REPLACE FUNCTION public.save_expense_draft(p_company_id uuid, p_expense_id uuid, p_expense_date date, p_expense_account_id uuid, p_paid_from_account_id uuid, p_amount_paise bigint, p_description text, p_notes text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  SELECT private.save_expense_draft_impl(
    p_company_id,p_expense_id,p_expense_date,p_expense_account_id,
    p_paid_from_account_id,p_amount_paise,p_description,p_notes
  );
$function$
;

CREATE OR REPLACE FUNCTION public.post_expense(p_company_id uuid, p_expense_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  SELECT private.post_expense_impl(p_company_id,p_expense_id);
$function$
;

REVOKE ALL ON FUNCTION private.save_expense_draft_impl(uuid,uuid,date,uuid,uuid,bigint,text,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION private.post_expense_impl(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.save_expense_draft_impl(uuid,uuid,date,uuid,uuid,bigint,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION private.post_expense_impl(uuid,uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.save_expense_draft(uuid,uuid,date,uuid,uuid,bigint,text,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.post_expense(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_expense_draft(uuid,uuid,date,uuid,uuid,bigint,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.post_expense(uuid,uuid) TO authenticated;

COMMIT;