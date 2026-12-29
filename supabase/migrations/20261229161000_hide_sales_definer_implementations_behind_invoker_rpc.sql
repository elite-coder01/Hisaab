DO $$
DECLARE v_definition text;
BEGIN
  SELECT pg_get_functiondef('public.save_sale_draft(uuid,uuid,uuid,date,date,text,text,text,text,text,bigint,text,jsonb)'::regprocedure) INTO v_definition;
  v_definition := replace(v_definition,'FUNCTION public.save_sale_draft(','FUNCTION private.save_sale_draft_impl(');
  EXECUTE v_definition;

  SELECT pg_get_functiondef('public.post_sale_invoice(uuid,uuid)'::regprocedure) INTO v_definition;
  v_definition := replace(v_definition,'FUNCTION public.post_sale_invoice(','FUNCTION private.post_sale_invoice_impl(');
  EXECUTE v_definition;
END;
$$;

DROP FUNCTION public.save_sale_draft(uuid,uuid,uuid,date,date,text,text,text,text,text,bigint,text,jsonb);
DROP FUNCTION public.post_sale_invoice(uuid,uuid);

CREATE FUNCTION public.save_sale_draft(
  p_company_id uuid,p_sale_id uuid,p_customer_id uuid,p_invoice_date date,p_due_date date,
  p_tax_mode text,p_supply_type text,p_place_of_supply_state_code text,p_payment_mode text,
  p_payment_method text,p_paid_paise bigint,p_notes text,p_lines jsonb
)
RETURNS uuid
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.save_sale_draft_impl(
    p_company_id,p_sale_id,p_customer_id,p_invoice_date,p_due_date,p_tax_mode,p_supply_type,
    p_place_of_supply_state_code,p_payment_mode,p_payment_method,p_paid_paise,p_notes,p_lines
  );
$$;

CREATE FUNCTION public.post_sale_invoice(p_company_id uuid,p_sale_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.post_sale_invoice_impl(p_company_id,p_sale_id);
$$;

REVOKE ALL ON FUNCTION private.save_sale_draft_impl(uuid,uuid,uuid,date,date,text,text,text,text,text,bigint,text,jsonb) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION private.post_sale_invoice_impl(uuid,uuid) FROM PUBLIC,anon;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.save_sale_draft_impl(uuid,uuid,uuid,date,date,text,text,text,text,text,bigint,text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION private.post_sale_invoice_impl(uuid,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.save_sale_draft(uuid,uuid,uuid,date,date,text,text,text,text,text,bigint,text,jsonb) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.post_sale_invoice(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_sale_draft(uuid,uuid,uuid,date,date,text,text,text,text,text,bigint,text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.post_sale_invoice(uuid,uuid) TO authenticated;