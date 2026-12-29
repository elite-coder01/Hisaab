begin;

create table public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  payment_id uuid not null,
  sale_id uuid,
  purchase_id uuid,
  amount_paise bigint not null check (amount_paise > 0),
  created_at timestamptz not null default now(),
  unique (company_id, id),
  foreign key (company_id, payment_id) references public.payments(company_id, id) on delete cascade,
  foreign key (company_id, sale_id) references public.sales(company_id, id),
  foreign key (company_id, purchase_id) references public.purchases(company_id, id),
  check ((sale_id is not null and purchase_id is null) or (sale_id is null and purchase_id is not null))
);

create index payment_allocations_payment_idx on public.payment_allocations(company_id, payment_id);
create index payment_allocations_sale_idx on public.payment_allocations(company_id, sale_id) where sale_id is not null;
create index payment_allocations_purchase_idx on public.payment_allocations(company_id, purchase_id) where purchase_id is not null;

alter table public.payment_allocations enable row level security;
create policy payment_allocations_select_member on public.payment_allocations
for select to authenticated using (private.is_company_member(company_id));
create policy payment_allocations_insert_staff on public.payment_allocations
for insert to authenticated with check (private.has_company_role(company_id, array['OWNER','MANAGER','STAFF']));
create policy payment_allocations_update_admin on public.payment_allocations
for update to authenticated using (private.has_company_role(company_id, array['OWNER','MANAGER']))
with check (private.has_company_role(company_id, array['OWNER','MANAGER']));
grant select, insert, update on public.payment_allocations to authenticated;

create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id, display_name, phone)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'name', new.raw_user_meta_data ->> 'full_name', ''),
    coalesce(new.phone, '')
  ) on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function private.handle_new_user() from public, anon, authenticated;
drop trigger if exists on_auth_user_created_hisaab on auth.users;
create trigger on_auth_user_created_hisaab after insert on auth.users
for each row execute function private.handle_new_user();

create or replace function private.validate_payment_allocation()
returns trigger language plpgsql set search_path = '' as $$
declare v_type text; v_total bigint; v_payment_amount bigint;
begin
  select transaction_type, amount_paise into v_type, v_payment_amount
  from public.payments where company_id = new.company_id and id = new.payment_id for update;
  if v_type = 'RECEIPT' and (new.sale_id is null or new.purchase_id is not null) then
    raise exception 'Customer receipts can only be allocated to sales invoices';
  end if;
  if v_type = 'PAYMENT' and (new.purchase_id is null or new.sale_id is not null) then
    raise exception 'Supplier payments can only be allocated to purchase bills';
  end if;
  select coalesce(sum(amount_paise),0) into v_total
  from public.payment_allocations
  where company_id = new.company_id and payment_id = new.payment_id
    and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid);
  if v_total + new.amount_paise > v_payment_amount then
    raise exception 'Payment allocations cannot exceed the payment amount';
  end if;
  return new;
end;
$$;
create trigger payment_allocations_validate before insert or update on public.payment_allocations
for each row execute function private.validate_payment_allocation();

create or replace function private.record_change_event()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb;
  v_company_id uuid;
  v_entity_id uuid;
  v_version bigint;
  v_action text;
  v_actor uuid;
begin
  if tg_op = 'DELETE' then v_row := to_jsonb(old); v_action := 'DELETE';
  else v_row := to_jsonb(new); v_action := case when tg_op = 'INSERT' then 'INSERT' else 'UPDATE' end; end if;

  if tg_table_name = 'companies' then
    v_company_id := (v_row ->> 'id')::uuid;
    v_entity_id := v_company_id;
  else
    v_company_id := (v_row ->> 'company_id')::uuid;
    v_entity_id := coalesce((v_row ->> 'id')::uuid, v_company_id);
  end if;
  v_version := coalesce((v_row ->> 'version')::bigint, 1);
  v_actor := (select auth.uid());

  insert into public.sync_events(company_id, entity_type, entity_id, operation_type, entity_version)
  values (v_company_id, tg_table_name, v_entity_id,
    case when tg_op = 'DELETE' then 'DELETE' else 'UPSERT' end, v_version);
  insert into public.audit_logs(company_id, actor_id, action, entity_type, entity_id, details)
  values (v_company_id, v_actor, v_action, tg_table_name, v_entity_id, jsonb_build_object('source','database_trigger'));

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function private.record_change_event() from public, anon, authenticated;

create trigger companies_change_event after insert or update or delete on public.companies for each row execute function private.record_change_event();
create trigger company_settings_change_event after insert or update or delete on public.company_settings for each row execute function private.record_change_event();
create trigger company_members_change_event after insert or update or delete on public.company_members for each row execute function private.record_change_event();
create trigger customers_change_event after insert or update or delete on public.customers for each row execute function private.record_change_event();
create trigger suppliers_change_event after insert or update or delete on public.suppliers for each row execute function private.record_change_event();
create trigger products_change_event after insert or update or delete on public.products for each row execute function private.record_change_event();
create trigger warehouses_change_event after insert or update or delete on public.warehouses for each row execute function private.record_change_event();
create trigger accounts_change_event after insert or update or delete on public.accounts for each row execute function private.record_change_event();
create trigger sales_change_event after insert or update or delete on public.sales for each row execute function private.record_change_event();
create trigger sale_items_change_event after insert or update or delete on public.sale_items for each row execute function private.record_change_event();
create trigger purchases_change_event after insert or update or delete on public.purchases for each row execute function private.record_change_event();
create trigger purchase_items_change_event after insert or update or delete on public.purchase_items for each row execute function private.record_change_event();
create trigger payments_change_event after insert or update or delete on public.payments for each row execute function private.record_change_event();
create trigger payment_allocations_change_event after insert or update or delete on public.payment_allocations for each row execute function private.record_change_event();
create trigger expenses_change_event after insert or update or delete on public.expenses for each row execute function private.record_change_event();
create trigger journal_entries_change_event after insert or update or delete on public.journal_entries for each row execute function private.record_change_event();
create trigger journal_lines_change_event after insert or update or delete on public.journal_lines for each row execute function private.record_change_event();
create trigger stock_movements_change_event after insert or update or delete on public.stock_movements for each row execute function private.record_change_event();

create or replace function private.clear_applied_sync_payload()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'APPLIED' then
    new.payload := '{}'::jsonb;
    new.error_message := '';
    new.processed_at := coalesce(new.processed_at, now());
  end if;
  return new;
end;
$$;
create trigger sync_operations_clear_payload before update on public.sync_operations
for each row execute function private.clear_applied_sync_payload();

commit;
