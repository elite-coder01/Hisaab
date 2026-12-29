DO $$
DECLARE definition text; journal_pos integer; loop_pos integer;
BEGIN
  SELECT pg_get_functiondef('private.close_financial_year_impl(uuid,date,date)'::regprocedure) INTO definition;
  journal_pos:=position('INSERT INTO public.journal_entries' IN definition);
  loop_pos:=position('FOR v_line IN' IN definition);
  IF journal_pos=0 OR loop_pos=0 OR journal_pos>loop_pos THEN
    RAISE EXCEPTION 'Financial year close must create the draft journal before inserting journal lines';
  END IF;
END $$;