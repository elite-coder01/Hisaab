DO $$
DECLARE trigger_definition text; close_definition text;
BEGIN
  SELECT pg_get_functiondef('private.prevent_posting_to_closed_year()'::regprocedure) INTO trigger_definition;
  SELECT pg_get_functiondef('private.close_financial_year_impl(uuid,date,date)'::regprocedure) INTO close_definition;
  IF position('controlled closing operation' IN trigger_definition)=0 THEN
    RAISE EXCEPTION 'Year-close journal guard is missing its controlled-operation check';
  END IF;
  IF position('INSERT INTO public.year_closings' IN close_definition)=0
     OR position('UPDATE public.journal_entries SET status' IN close_definition)=0
     OR position('INSERT INTO public.year_closings' IN close_definition)>position('UPDATE public.journal_entries SET status' IN close_definition) THEN
    RAISE EXCEPTION 'Closing record must be created before the closing journal is posted';
  END IF;
END $$;