begin;
revoke all privileges on all tables in schema public from anon, authenticated;
revoke all privileges on all sequences in schema public from anon, authenticated;
revoke all on schema public from anon;
grant usage on schema public to authenticated;
grant select, insert, update on
  public.profiles, public.companies, public.company_members, public.devices,
  public.company_settings, public.customers, public.suppliers, public.products,
  public.warehouses, public.accounts, public.document_sequences, public.sales,
  public.sale_items, public.purchases, public.purchase_items, public.payments,
  public.expenses, public.journal_entries, public.journal_lines, public.stock_movements,
  public.audit_logs, public.sync_operations, public.sync_events, public.sync_cursors
to authenticated;
revoke insert, update on public.audit_logs, public.sync_events, public.sync_cursors from authenticated;
revoke insert, update on public.company_members from authenticated;

drop policy if exists payments_insert_staff on public.payments;
drop policy if exists payments_update_admin on public.payments;
drop policy if exists expenses_insert_staff on public.expenses;
drop policy if exists expenses_update_admin on public.expenses;
create policy payments_insert_draft_staff on public.payments for insert to authenticated
with check (status = 'DRAFT' and created_by = (select auth.uid()) and private.has_company_role(company_id, array['OWNER','MANAGER','STAFF']));
create policy payments_update_draft_admin on public.payments for update to authenticated
using (status = 'DRAFT' and private.has_company_role(company_id, array['OWNER','MANAGER']))
with check (status = 'DRAFT' and private.has_company_role(company_id, array['OWNER','MANAGER']));
create policy expenses_insert_draft_staff on public.expenses for insert to authenticated
with check (status = 'DRAFT' and created_by = (select auth.uid()) and private.has_company_role(company_id, array['OWNER','MANAGER','STAFF']));
create policy expenses_update_draft_admin on public.expenses for update to authenticated
using (status = 'DRAFT' and private.has_company_role(company_id, array['OWNER','MANAGER']))
with check (status = 'DRAFT' and private.has_company_role(company_id, array['OWNER','MANAGER']));

drop policy if exists accounts_insert_staff on public.accounts;
drop policy if exists accounts_update_admin on public.accounts;
create policy accounts_insert_admin on public.accounts for insert to authenticated
with check (private.has_company_role(company_id, array['OWNER','MANAGER']));
create policy accounts_update_admin on public.accounts for update to authenticated
using (private.has_company_role(company_id, array['OWNER','MANAGER'])) with check (private.has_company_role(company_id, array['OWNER','MANAGER']));

drop policy if exists warehouses_insert_staff on public.warehouses;
drop policy if exists warehouses_update_admin on public.warehouses;
create policy warehouses_insert_admin on public.warehouses for insert to authenticated
with check (private.has_company_role(company_id, array['OWNER','MANAGER']));
create policy warehouses_update_admin on public.warehouses for update to authenticated
using (private.has_company_role(company_id, array['OWNER','MANAGER'])) with check (private.has_company_role(company_id, array['OWNER','MANAGER']));

drop policy if exists document_sequences_insert_staff on public.document_sequences;
drop policy if exists document_sequences_update_admin on public.document_sequences;
create policy document_sequences_insert_admin on public.document_sequences for insert to authenticated
with check (private.has_company_role(company_id, array['OWNER','MANAGER']));
create policy document_sequences_update_admin on public.document_sequences for update to authenticated
using (private.has_company_role(company_id, array['OWNER','MANAGER'])) with check (private.has_company_role(company_id, array['OWNER','MANAGER']));

create or replace function private.initialize_company()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_fy text;
begin
  insert into public.company_members(company_id, user_id, role, status) values (new.id, new.owner_user_id, 'OWNER', 'ACTIVE');
  insert into public.company_settings(company_id, legal_name) values (new.id, new.name);
  insert into public.warehouses(company_id, name, is_default) values (new.id, 'Main Warehouse', true);
  insert into public.accounts(company_id, code, name, account_type, is_system) values
    (new.id, '1000', 'Cash', 'ASSET', true),
    (new.id, '1010', 'Bank', 'ASSET', true),
    (new.id, '1100', 'Accounts Receivable', 'ASSET', true),
    (new.id, '1200', 'Inventory', 'ASSET', true),
    (new.id, '2000', 'Accounts Payable', 'LIABILITY', true),
    (new.id, '3000', 'Owner Capital', 'EQUITY', true),
    (new.id, '4000', 'Sales', 'INCOME', true),
    (new.id, '4100', 'Other Income', 'INCOME', true),
    (new.id, '5000', 'Purchases', 'EXPENSE', true),
    (new.id, '5100', 'Operating Expenses', 'EXPENSE', true);
  v_fy := case when extract(month from current_date) >= new.financial_year_start_month
    then extract(year from current_date)::int::text || '-' || (extract(year from current_date)::int + 1)::text
    else (extract(year from current_date)::int - 1)::text || '-' || extract(year from current_date)::int::text end;
  insert into public.document_sequences(company_id, document_type, financial_year, prefix, next_number) values
    (new.id, 'SALE', v_fy, 'INV', 1), (new.id, 'PURCHASE', v_fy, 'PUR', 1),
    (new.id, 'RECEIPT', v_fy, 'REC', 1), (new.id, 'PAYMENT', v_fy, 'PAY', 1),
    (new.id, 'EXPENSE', v_fy, 'EXP', 1);
  return new;
end;
$$;
revoke all on function private.initialize_company() from public, anon, authenticated;
create trigger companies_initialize_after_insert after insert on public.companies
for each row execute function private.initialize_company();

create or replace function private.prevent_posted_financial_document()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'DRAFT' then raise exception 'Financial documents must be created as drafts before posting'; end if;
    return new;
  end if;
  if old.status in ('POSTED','VOID') then raise exception 'Posted or void financial documents are immutable; use a reversal'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
create trigger sales_immutable_after_post before insert or update or delete on public.sales
for each row execute function private.prevent_posted_financial_document();
create trigger purchases_immutable_after_post before insert or update or delete on public.purchases
for each row execute function private.prevent_posted_financial_document();
create trigger payments_immutable_after_post before insert or update or delete on public.payments
for each row execute function private.prevent_posted_financial_document();
create trigger expenses_immutable_after_post before insert or update or delete on public.expenses
for each row execute function private.prevent_posted_financial_document();

create or replace function private.prevent_invoice_line_mutation()
returns trigger language plpgsql set search_path = '' as $$
declare v_status text;
begin
  if tg_op in ('UPDATE','DELETE') then
    if tg_table_name = 'sale_items' then
      select status into v_status from public.sales where company_id = old.company_id and id = old.sale_id for update;
    else
      select status into v_status from public.purchases where company_id = old.company_id and id = old.purchase_id for update;
    end if;
    if v_status is distinct from 'DRAFT' then raise exception 'Invoice lines can only be changed while the invoice is a draft'; end if;
  end if;
  if tg_op in ('INSERT','UPDATE') then
    if tg_table_name = 'sale_items' then
      select status into v_status from public.sales where company_id = new.company_id and id = new.sale_id for update;
    else
      select status into v_status from public.purchases where company_id = new.company_id and id = new.purchase_id for update;
    end if;
    if v_status is distinct from 'DRAFT' then raise exception 'Invoice lines can only be changed while the invoice is a draft'; end if;
    return new;
  end if;
  return old;
end;
$$;
create trigger sale_items_draft_guard before insert or update or delete on public.sale_items
for each row execute function private.prevent_invoice_line_mutation();
create trigger purchase_items_draft_guard before insert or update or delete on public.purchase_items
for each row execute function private.prevent_invoice_line_mutation();

do $$
declare r record;
begin
  for r in select tablename, policyname from pg_policies where schemaname = 'hisaab_legacy'
  loop execute format('drop policy %I on hisaab_legacy.%I', r.policyname, r.tablename); end loop;
  for r in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='hisaab_legacy' and c.relkind in ('r','p')
  loop execute format('alter table hisaab_legacy.%I disable row level security', r.relname); end loop;
end $$;
revoke all privileges on all tables in schema hisaab_legacy from public, anon, authenticated;
revoke all privileges on all sequences in schema hisaab_legacy from public, anon, authenticated;
revoke all privileges on all functions in schema hisaab_legacy from public, anon, authenticated;
commit;
