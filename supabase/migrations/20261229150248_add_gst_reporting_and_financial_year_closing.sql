BEGIN;
CREATE TABLE IF NOT EXISTS public.year_closings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  fiscal_year text NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  journal_entry_id uuid NOT NULL,
  closed_by uuid NOT NULL REFERENCES auth.users(id),
  closed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT year_closings_date_check CHECK (end_date >= start_date),
  CONSTRAINT year_closings_company_fy_key UNIQUE (company_id,fiscal_year),
  CONSTRAINT year_closings_company_journal_key UNIQUE (company_id,journal_entry_id),
  CONSTRAINT year_closings_journal_fk FOREIGN KEY (company_id,journal_entry_id)
    REFERENCES public.journal_entries(company_id,id)
);
ALTER TABLE public.year_closings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.year_closings FROM PUBLIC,anon,authenticated;
GRANT SELECT ON TABLE public.year_closings TO authenticated;
DROP POLICY IF EXISTS year_closings_select_member ON public.year_closings;
CREATE POLICY year_closings_select_member ON public.year_closings
  FOR SELECT TO authenticated USING (private.is_company_member(company_id));

CREATE OR REPLACE FUNCTION private.prevent_posting_to_closed_year()
RETURNS trigger LANGUAGE plpgsql SET search_path TO ''
AS $function$
DECLARE v_date date;
BEGIN
  IF NEW.status IS DISTINCT FROM 'POSTED' OR OLD.status='POSTED' THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='journal_entries' THEN
    IF NEW.source_type='YEAR_CLOSE' THEN
      IF NOT EXISTS(SELECT 1 FROM public.year_closings yc WHERE yc.company_id=NEW.company_id AND yc.journal_entry_id=NEW.id AND yc.end_date=NEW.entry_date) THEN
        RAISE EXCEPTION 'Year-end closing journals can only be posted by the controlled closing operation';
      END IF;
      RETURN NEW;
    END IF;
    v_date:=NEW.entry_date;
  ELSIF TG_TABLE_NAME='sales' THEN v_date:=NEW.invoice_date;
  ELSIF TG_TABLE_NAME='purchases' THEN v_date:=NEW.bill_date;
  ELSIF TG_TABLE_NAME='expenses' THEN v_date:=NEW.expense_date;
  ELSIF TG_TABLE_NAME='payments' THEN v_date:=NEW.transaction_date;
  ELSE RETURN NEW;
  END IF;
  IF EXISTS(SELECT 1 FROM public.year_closings yc WHERE yc.company_id=NEW.company_id AND v_date BETWEEN yc.start_date AND yc.end_date) THEN
    RAISE EXCEPTION 'This financial year is closed. Backdated posting is not allowed';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS journal_entries_closed_year_guard ON public.journal_entries;
CREATE TRIGGER journal_entries_closed_year_guard BEFORE UPDATE OF status ON public.journal_entries FOR EACH ROW EXECUTE FUNCTION private.prevent_posting_to_closed_year();
DROP TRIGGER IF EXISTS sales_closed_year_guard ON public.sales;
CREATE TRIGGER sales_closed_year_guard BEFORE UPDATE OF status ON public.sales FOR EACH ROW EXECUTE FUNCTION private.prevent_posting_to_closed_year();
DROP TRIGGER IF EXISTS purchases_closed_year_guard ON public.purchases;
CREATE TRIGGER purchases_closed_year_guard BEFORE UPDATE OF status ON public.purchases FOR EACH ROW EXECUTE FUNCTION private.prevent_posting_to_closed_year();
DROP TRIGGER IF EXISTS expenses_closed_year_guard ON public.expenses;
CREATE TRIGGER expenses_closed_year_guard BEFORE UPDATE OF status ON public.expenses FOR EACH ROW EXECUTE FUNCTION private.prevent_posting_to_closed_year();
DROP TRIGGER IF EXISTS payments_closed_year_guard ON public.payments;
CREATE TRIGGER payments_closed_year_guard BEFORE UPDATE OF status ON public.payments FOR EACH ROW EXECUTE FUNCTION private.prevent_posting_to_closed_year();

CREATE OR REPLACE FUNCTION private.close_financial_year_impl(p_company_id uuid,p_start_date date,p_end_date date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_user uuid:=auth.uid(); v_start_month smallint; v_fy text;
  v_entry_id uuid:=gen_random_uuid(); v_entry_number text; v_retained_id uuid;
  v_line record; v_balance bigint; v_total_income bigint:=0; v_total_expense bigint:=0;
  v_profit bigint:=0; v_lines integer:=0;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT private.has_company_role(p_company_id,ARRAY['OWNER','MANAGER']) THEN RAISE EXCEPTION 'Only an owner or manager can close a financial year'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_start_date::text,0));
  SELECT financial_year_start_month INTO v_start_month FROM public.companies WHERE id=p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Business not found'; END IF;
  IF p_start_date IS NULL OR p_end_date IS NULL OR extract(day FROM p_start_date)<>1
    OR extract(month FROM p_start_date)<>v_start_month OR p_end_date<>(p_start_date+interval '1 year - 1 day')::date THEN
    RAISE EXCEPTION 'Selected dates do not match a complete configured financial year';
  END IF;
  IF p_end_date>=current_date THEN RAISE EXCEPTION 'A financial year can only be closed after its final date has passed'; END IF;
  v_fy:=extract(year FROM p_start_date)::int::text||'-'||extract(year FROM (p_start_date+interval '1 year'))::int::text;
  v_entry_number:='CLOSE-'||v_fy;
  IF EXISTS(SELECT 1 FROM public.year_closings WHERE company_id=p_company_id AND fiscal_year=v_fy) THEN RAISE EXCEPTION 'Financial year % is already closed',v_fy; END IF;
  IF EXISTS(SELECT 1 FROM public.journal_entries WHERE company_id=p_company_id AND status='DRAFT' AND entry_date BETWEEN p_start_date AND p_end_date)
    OR EXISTS(SELECT 1 FROM public.sales WHERE company_id=p_company_id AND status='DRAFT' AND invoice_date BETWEEN p_start_date AND p_end_date)
    OR EXISTS(SELECT 1 FROM public.purchases WHERE company_id=p_company_id AND status='DRAFT' AND bill_date BETWEEN p_start_date AND p_end_date)
    OR EXISTS(SELECT 1 FROM public.expenses WHERE company_id=p_company_id AND status='DRAFT' AND expense_date BETWEEN p_start_date AND p_end_date)
    OR EXISTS(SELECT 1 FROM public.payments WHERE company_id=p_company_id AND status='DRAFT' AND transaction_date BETWEEN p_start_date AND p_end_date) THEN
    RAISE EXCEPTION 'Post or remove all draft vouchers in this financial year before closing it';
  END IF;
  INSERT INTO public.accounts(company_id,code,name,account_type,is_system) VALUES(p_company_id,'3100','Retained Earnings','EQUITY',true) ON CONFLICT(company_id,code) DO NOTHING;
  SELECT id INTO v_retained_id FROM public.accounts WHERE company_id=p_company_id AND code='3100' AND account_type='EQUITY';
  IF v_retained_id IS NULL THEN RAISE EXCEPTION 'Account code 3100 is already used by a non-equity account'; END IF;
  INSERT INTO public.journal_entries(id,company_id,entry_number,entry_date,memo,source_type,source_id,status,created_by)
  VALUES(v_entry_id,p_company_id,v_entry_number,p_end_date,'Financial year closing '||v_fy,'YEAR_CLOSE',NULL,'DRAFT',v_user);
  FOR v_line IN
    SELECT a.id,a.account_type,coalesce(sum(jl.debit_paise),0)::bigint debit_total,coalesce(sum(jl.credit_paise),0)::bigint credit_total
    FROM public.accounts a JOIN public.journal_lines jl ON jl.company_id=a.company_id AND jl.account_id=a.id
    JOIN public.journal_entries je ON je.company_id=jl.company_id AND je.id=jl.journal_entry_id
    WHERE a.company_id=p_company_id AND a.account_type IN('INCOME','EXPENSE') AND je.status='POSTED'
      AND je.entry_date BETWEEN p_start_date AND p_end_date GROUP BY a.id,a.account_type ORDER BY a.id
  LOOP
    v_balance:=CASE WHEN v_line.account_type='INCOME' THEN v_line.credit_total-v_line.debit_total ELSE v_line.debit_total-v_line.credit_total END;
    IF v_balance<>0 THEN
      INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
      VALUES(p_company_id,v_entry_id,v_line.id,'Financial year closing '||v_fy,
        CASE WHEN (v_line.account_type='INCOME' AND v_balance>0) OR (v_line.account_type='EXPENSE' AND v_balance<0) THEN abs(v_balance) ELSE 0 END,
        CASE WHEN (v_line.account_type='EXPENSE' AND v_balance>0) OR (v_line.account_type='INCOME' AND v_balance<0) THEN abs(v_balance) ELSE 0 END);
      v_lines:=v_lines+1;
    END IF;
    IF v_line.account_type='INCOME' THEN v_total_income:=v_total_income+v_balance; ELSE v_total_expense:=v_total_expense+v_balance; END IF;
  END LOOP;
  IF v_lines=0 THEN RAISE EXCEPTION 'No posted income or expense balances exist for this financial year'; END IF;
  v_profit:=v_total_income-v_total_expense;
  IF v_profit>0 THEN
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_entry_id,v_retained_id,'Transfer net profit to retained earnings',0,v_profit);
  ELSIF v_profit<0 THEN
    INSERT INTO public.journal_lines(company_id,journal_entry_id,account_id,description,debit_paise,credit_paise)
    VALUES(p_company_id,v_entry_id,v_retained_id,'Transfer net loss to retained earnings',abs(v_profit),0);
  END IF;
  INSERT INTO public.year_closings(company_id,fiscal_year,start_date,end_date,journal_entry_id,closed_by)
  VALUES(p_company_id,v_fy,p_start_date,p_end_date,v_entry_id,v_user);
  UPDATE public.journal_entries SET status='POSTED' WHERE company_id=p_company_id AND id=v_entry_id AND status='DRAFT';
  RETURN jsonb_build_object('fiscal_year',v_fy,'journal_entry_id',v_entry_id,'journal_number',v_entry_number,
    'income_paise',v_total_income,'expense_paise',v_total_expense,'profit_paise',v_profit,'closed_at',now());
END;
$function$;
REVOKE ALL ON FUNCTION private.close_financial_year_impl(uuid,date,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.close_financial_year_impl(uuid,date,date) TO authenticated;
CREATE OR REPLACE FUNCTION public.close_financial_year(p_company_id uuid,p_start_date date,p_end_date date)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO ''
AS $function$ SELECT private.close_financial_year_impl(p_company_id,p_start_date,p_end_date); $function$;
REVOKE ALL ON FUNCTION public.close_financial_year(uuid,date,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.close_financial_year(uuid,date,date) TO authenticated;
COMMIT;