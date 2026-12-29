begin;
create or replace function private.guard_journal_entry()
returns trigger language plpgsql set search_path = '' as $$
declare v_debits bigint; v_credits bigint; v_lines bigint;
begin
  if tg_op = 'DELETE' then
    if old.status in ('POSTED','REVERSED') then raise exception 'Posted journal entries cannot be deleted; create a reversal'; end if;
    return old;
  end if;
  if tg_op = 'INSERT' and new.status <> 'DRAFT' then raise exception 'Journal entries must be created as drafts before posting'; end if;
  if tg_op = 'UPDATE' and old.status in ('POSTED','REVERSED') then raise exception 'Posted journal entries are immutable; create a reversal'; end if;
  if tg_op = 'UPDATE' and new.status = 'POSTED' then
    select count(*), coalesce(sum(debit_paise),0), coalesce(sum(credit_paise),0)
      into v_lines, v_debits, v_credits
    from public.journal_lines where company_id = new.company_id and journal_entry_id = new.id;
    if v_lines < 2 or v_debits <= 0 or v_debits <> v_credits then
      raise exception 'Journal entry must contain at least two lines and total debits must equal total credits';
    end if;
    new.posted_at := now();
  end if;
  return new;
end;
$$;
create or replace function private.guard_journal_line()
returns trigger language plpgsql set search_path = '' as $$
declare v_status text;
begin
  if tg_op = 'DELETE' then
    select status into v_status from public.journal_entries where company_id = old.company_id and id = old.journal_entry_id for update;
    if v_status is distinct from 'DRAFT' then raise exception 'Journal lines can only be changed while the entry is a draft'; end if;
    return old;
  end if;
  select status into v_status from public.journal_entries where company_id = new.company_id and id = new.journal_entry_id for update;
  if v_status is distinct from 'DRAFT' then raise exception 'Journal lines can only be changed while the entry is a draft'; end if;
  return new;
end;
$$;
create trigger journal_entries_guard before insert or update or delete on public.journal_entries
for each row execute function private.guard_journal_entry();
create trigger journal_lines_guard before insert or update or delete on public.journal_lines
for each row execute function private.guard_journal_line();

drop policy if exists sales_update_admin on public.sales;
create policy sales_update_draft_admin on public.sales for update to authenticated
using (status = 'DRAFT' and private.has_company_role(company_id, array['OWNER','MANAGER']))
with check (status = 'DRAFT' and private.has_company_role(company_id, array['OWNER','MANAGER']));
drop policy if exists purchases_update_admin on public.purchases;
create policy purchases_update_draft_admin on public.purchases for update to authenticated
using (status = 'DRAFT' and private.has_company_role(company_id, array['OWNER','MANAGER']))
with check (status = 'DRAFT' and private.has_company_role(company_id, array['OWNER','MANAGER']));
drop policy if exists sales_insert_staff on public.sales;
create policy sales_insert_draft_staff on public.sales for insert to authenticated
with check (status = 'DRAFT' and created_by = (select auth.uid()) and updated_by = (select auth.uid())
  and private.has_company_role(company_id, array['OWNER','MANAGER','STAFF']));
drop policy if exists purchases_insert_staff on public.purchases;
create policy purchases_insert_draft_admin on public.purchases for insert to authenticated
with check (status = 'DRAFT' and created_by = (select auth.uid()) and updated_by = (select auth.uid())
  and private.has_company_role(company_id, array['OWNER','MANAGER']));
commit;
