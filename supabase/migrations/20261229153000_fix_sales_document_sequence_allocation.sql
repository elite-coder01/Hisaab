DO $$
DECLARE v_definition text;
BEGIN
  SELECT pg_get_functiondef('public.post_sale_invoice(uuid,uuid)'::regprocedure) INTO v_definition;
  v_definition := replace(v_definition,
    'RETURNING prefix,next_number-1 INTO v_seq;',
    'RETURNING prefix,(next_number-1) AS allocated_number INTO v_seq;');
  v_definition := replace(v_definition,
    'RETURNING prefix,1::bigint INTO v_seq;',
    'RETURNING prefix,1::bigint AS allocated_number INTO v_seq;');
  v_definition := replace(v_definition,'v_seq.next_number::text','v_seq.allocated_number::text');
  EXECUTE v_definition;
END;
$$;