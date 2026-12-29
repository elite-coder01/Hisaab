begin;
create schema if not exists hisaab_legacy;
revoke all on schema hisaab_legacy from public, anon, authenticated;

do $$
declare r record;
begin
  for r in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r','p','v','m','f')
    order by c.relname
  loop
    execute format('alter table public.%I set schema hisaab_legacy', r.relname);
  end loop;

  for r in
    select p.oid::regprocedure as signature
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind in ('f','p')
  loop
    execute format('alter function %s set schema hisaab_legacy', r.signature);
  end loop;

  for r in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'S'
  loop
    execute format('alter sequence public.%I set schema hisaab_legacy', r.relname);
  end loop;
end $$;
commit;
