begin;

alter table public.payments alter column status set default 'DRAFT';
alter table public.expenses alter column status set default 'DRAFT';

drop policy if exists journal_entries_insert_staff on public.journal_entries;
create policy journal_entries_insert_draft_staff on public.journal_entries
for insert to authenticated
with check (status = 'DRAFT' and created_by = (select auth.uid())
  and private.has_company_role(company_id, array['OWNER','MANAGER','STAFF']));

create or replace function private.guard_journal_entry()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_debits bigint;
  v_credits bigint;
  v_lines bigint;
begin
  if tg_op = 'DELETE' then
    if old.status in ('POSTED','REVERSED') then
      raise exception 'Posted journal entries cannot be deleted; create a reversal';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' and new.status <> 'DRAFT' then
    raise exception 'Journal entries must be created as drafts before posting';
  end if;

  if tg_op = 'UPDATE' and old.status in ('POSTED','REVERSED') then
    raise exception 'Posted journal entries are immutable; create a reversal';
  end if;

  if tg_op = 'UPDATE' and new.status = 'POSTED' then
    select count(*), coalesce(sum(debit_paise),0), coalesce(sum(credit_paise),0)
      into v_lines, v_debits, v_credits
    from public.journal_lines
    where company_id = new.company_id and journal_entry_id = new.id;

    if v_lines < 2 or v_debits <= 0 or v_debits <> v_credits then
      raise exception 'Journal entry must contain at least two lines and total debits must equal total credits';
    end if;
    new.posted_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists journal_entries_guard on public.journal_entries;
create trigger journal_entries_guard
before insert or update or delete on public.journal_entries
for each row execute function private.guard_journal_entry();

create or replace function private.prevent_posted_financial_document()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'DRAFT' then
      raise exception 'Financial documents must be created as drafts before posting';
    end if;
    return new;
  end if;
  if old.status in ('POSTED','VOID') then
    raise exception 'Posted or void financial documents are immutable; use a reversal';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists sales_immutable_after_post on public.sales;
drop trigger if exists purchases_immutable_after_post on public.purchases;
drop trigger if exists payments_immutable_after_post on public.payments;
drop trigger if exists expenses_immutable_after_post on public.expenses;
create trigger sales_immutable_after_post before insert or update or delete on public.sales
for each row execute function private.prevent_posted_financial_document();
create trigger purchases_immutable_after_post before insert or update or delete on public.purchases
for each row execute function private.prevent_posted_financial_document();
create trigger payments_immutable_after_post before insert or update or delete on public.payments
for each row execute function private.prevent_posted_financial_document();
create trigger expenses_immutable_after_post before insert or update or delete on public.expenses
for each row execute function private.prevent_posted_financial_document();

create or replace function private.prevent_invoice_line_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status text;
begin
  if tg_op in ('UPDATE','DELETE') then
    if tg_table_name = 'sale_items' then
      select status into v_status from public.sales
       where company_id = old.company_id and id = old.sale_id for update;
    else
      select status into v_status from public.purchases
       where company_id = old.company_id and id = old.purchase_id for update;
    end if;
    if v_status is distinct from 'DRAFT' then
      raise exception 'Invoice lines can only be changed while the invoice is a draft';
    end if;
  end if;

  if tg_op in ('INSERT','UPDATE') then
    if tg_table_name = 'sale_items' then
      select status into v_status from public.sales
       where company_id = new.company_id and id = new.sale_id for update;
    else
      select status into v_status from public.purchases
       where company_id = new.company_id and id = new.purchase_id for update;
    end if;
    if v_status is distinct from 'DRAFT' then
      raise exception 'Invoice lines can only be changed while the invoice is a draft';
    end if;
    return new;
  end if;
  return old;
end;
$$;

do $$
declare r record;
begin
  for r in select tablename, policyname from pg_policies where schemaname = 'hisaab_legacy'
  loop
    execute format('drop policy %I on hisaab_legacy.%I', r.policyname, r.tablename);
  end loop;
  for r in
    select c.relname
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='hisaab_legacy' and c.relkind in ('r','p')
  loop
    execute format('alter table hisaab_legacy.%I disable row level security', r.relname);
  end loop;
end $$;

revoke all privileges on all tables in schema hisaab_legacy from public, anon, authenticated;
revoke all privileges on all sequences in schema hisaab_legacy from public, anon, authenticated;
revoke all privileges on all functions in schema hisaab_legacy from public, anon, authenticated;

commit;
