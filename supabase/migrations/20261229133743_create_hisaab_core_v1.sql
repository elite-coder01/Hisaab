begin;
create extension if not exists pgcrypto;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  phone text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 160),
  owner_user_id uuid not null references auth.users(id),
  currency_code text not null default 'INR' check (currency_code = 'INR'),
  timezone text not null default 'Asia/Kolkata',
  financial_year_start_month smallint not null default 4 check (financial_year_start_month between 1 and 12),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_user_id)
);

create table public.company_members (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('OWNER','MANAGER','STAFF','VIEWER')),
  status text not null default 'ACTIVE' check (status in ('INVITED','ACTIVE','REVOKED')),
  created_at timestamptz not null default now(),
  unique (company_id, user_id)
);

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  device_name text not null default '',
  platform text not null check (platform in ('WINDOWS','ANDROID')),
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (company_id, id)
);

create table public.company_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  legal_name text not null default '',
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  gstin text not null default '',
  invoice_prefix text not null default 'INV',
  decimal_places smallint not null default 2 check (decimal_places between 0 and 3),
  updated_at timestamptz not null default now()
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 160),
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  opening_balance_paise bigint not null default 0,
  notes text not null default '',
  version bigint not null default 1 check (version > 0),
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (company_id, id)
);

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 160),
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  opening_balance_paise bigint not null default 0,
  notes text not null default '',
  version bigint not null default 1 check (version > 0),
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (company_id, id)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 180),
  sku text not null default '',
  unit_name text not null default 'pcs',
  sale_price_paise bigint not null default 0 check (sale_price_paise >= 0),
  purchase_price_paise bigint not null default 0 check (purchase_price_paise >= 0),
  track_inventory boolean not null default true,
  version bigint not null default 1 check (version > 0),
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (company_id, id),
  unique (company_id, sku)
);

create table public.warehouses (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, name)
);

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  code text not null,
  name text not null,
  account_type text not null check (account_type in ('ASSET','LIABILITY','EQUITY','INCOME','EXPENSE')),
  parent_id uuid,
  is_system boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, code),
  foreign key (company_id, parent_id) references public.accounts(company_id, id)
);

create table public.document_sequences (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  document_type text not null check (document_type in ('SALE','PURCHASE','RECEIPT','PAYMENT','EXPENSE')),
  financial_year text not null,
  prefix text not null,
  next_number bigint not null default 1 check (next_number > 0),
  unique (company_id, document_type, financial_year)
);

create table public.sales (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  invoice_number text not null,
  customer_id uuid,
  invoice_date date not null default current_date,
  due_date date,
  status text not null default 'DRAFT' check (status in ('DRAFT','POSTED','VOID')),
  subtotal_paise bigint not null default 0 check (subtotal_paise >= 0),
  discount_paise bigint not null default 0 check (discount_paise >= 0),
  tax_paise bigint not null default 0 check (tax_paise >= 0),
  total_paise bigint not null default 0 check (total_paise >= 0),
  notes text not null default '',
  version bigint not null default 1 check (version > 0),
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, invoice_number),
  foreign key (company_id, customer_id) references public.customers(company_id, id)
);

create table public.sale_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  sale_id uuid not null,
  product_id uuid,
  description text not null,
  quantity numeric(18,3) not null check (quantity > 0),
  unit_price_paise bigint not null check (unit_price_paise >= 0),
  discount_paise bigint not null default 0 check (discount_paise >= 0),
  tax_paise bigint not null default 0 check (tax_paise >= 0),
  line_total_paise bigint not null check (line_total_paise >= 0),
  foreign key (company_id, sale_id) references public.sales(company_id, id) on delete cascade,
  foreign key (company_id, product_id) references public.products(company_id, id)
);

create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  bill_number text not null,
  supplier_id uuid,
  bill_date date not null default current_date,
  due_date date,
  status text not null default 'DRAFT' check (status in ('DRAFT','POSTED','VOID')),
  subtotal_paise bigint not null default 0 check (subtotal_paise >= 0),
  discount_paise bigint not null default 0 check (discount_paise >= 0),
  tax_paise bigint not null default 0 check (tax_paise >= 0),
  total_paise bigint not null default 0 check (total_paise >= 0),
  notes text not null default '',
  version bigint not null default 1 check (version > 0),
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, bill_number),
  foreign key (company_id, supplier_id) references public.suppliers(company_id, id)
);

create table public.purchase_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  purchase_id uuid not null,
  product_id uuid,
  description text not null,
  quantity numeric(18,3) not null check (quantity > 0),
  unit_cost_paise bigint not null check (unit_cost_paise >= 0),
  discount_paise bigint not null default 0 check (discount_paise >= 0),
  tax_paise bigint not null default 0 check (tax_paise >= 0),
  line_total_paise bigint not null check (line_total_paise >= 0),
  foreign key (company_id, purchase_id) references public.purchases(company_id, id) on delete cascade,
  foreign key (company_id, product_id) references public.products(company_id, id)
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  document_number text not null,
  transaction_type text not null check (transaction_type in ('RECEIPT','PAYMENT')),
  customer_id uuid,
  supplier_id uuid,
  account_id uuid not null,
  transaction_date date not null default current_date,
  amount_paise bigint not null check (amount_paise > 0),
  method text not null check (method in ('CASH','UPI','BANK','CHEQUE','OTHER')),
  reference text not null default '',
  notes text not null default '',
  status text not null default 'DRAFT' check (status in ('DRAFT','POSTED','VOID')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, document_number),
  foreign key (company_id, customer_id) references public.customers(company_id, id),
  foreign key (company_id, supplier_id) references public.suppliers(company_id, id),
  foreign key (company_id, account_id) references public.accounts(company_id, id),
  check ((transaction_type = 'RECEIPT' and customer_id is not null and supplier_id is null)
    or (transaction_type = 'PAYMENT' and supplier_id is not null and customer_id is null))
);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  document_number text not null,
  expense_date date not null default current_date,
  expense_account_id uuid not null,
  paid_from_account_id uuid not null,
  amount_paise bigint not null check (amount_paise > 0),
  description text not null,
  notes text not null default '',
  status text not null default 'DRAFT' check (status in ('DRAFT','POSTED','VOID')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, document_number),
  foreign key (company_id, expense_account_id) references public.accounts(company_id, id),
  foreign key (company_id, paid_from_account_id) references public.accounts(company_id, id)
);

create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  entry_number text not null,
  entry_date date not null default current_date,
  memo text not null default '',
  source_type text not null default 'MANUAL',
  source_id uuid,
  status text not null default 'DRAFT' check (status in ('DRAFT','POSTED','REVERSED')),
  reversal_of uuid,
  created_by uuid not null references auth.users(id),
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, entry_number),
  foreign key (company_id, reversal_of) references public.journal_entries(company_id, id)
);

create table public.journal_lines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  journal_entry_id uuid not null,
  account_id uuid not null,
  description text not null default '',
  debit_paise bigint not null default 0 check (debit_paise >= 0),
  credit_paise bigint not null default 0 check (credit_paise >= 0),
  created_at timestamptz not null default now(),
  foreign key (company_id, journal_entry_id) references public.journal_entries(company_id, id) on delete cascade,
  foreign key (company_id, account_id) references public.accounts(company_id, id),
  check ((debit_paise > 0 and credit_paise = 0) or (credit_paise > 0 and debit_paise = 0))
);

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  product_id uuid not null,
  warehouse_id uuid,
  movement_type text not null check (movement_type in ('OPENING','PURCHASE','SALE','ADJUSTMENT','RETURN','REVERSAL')),
  quantity_delta numeric(18,3) not null check (quantity_delta <> 0),
  unit_cost_paise bigint not null default 0 check (unit_cost_paise >= 0),
  reference_type text not null default '',
  reference_id uuid,
  reason text not null default '',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (company_id, product_id) references public.products(company_id, id),
  foreign key (company_id, warehouse_id) references public.warehouses(company_id, id)
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id) on delete cascade,
  actor_id uuid references auth.users(id),
  action text not null,
  entity_type text not null,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.sync_operations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  device_id uuid not null,
  idempotency_key text not null,
  operation_type text not null,
  entity_type text not null,
  entity_id uuid not null,
  payload jsonb not null,
  payload_hash text not null,
  status text not null default 'PENDING' check (status in ('PENDING','APPLIED','REJECTED')),
  result jsonb not null default '{}'::jsonb,
  error_message text not null default '',
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (company_id, idempotency_key),
  foreign key (company_id, device_id) references public.devices(company_id, id)
);

create table public.sync_events (
  sequence_id bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id) on delete cascade,
  entity_type text not null,
  entity_id uuid not null,
  operation_type text not null check (operation_type in ('UPSERT','DELETE')),
  entity_version bigint not null,
  created_at timestamptz not null default now()
);

create table public.sync_cursors (
  company_id uuid not null references public.companies(id) on delete cascade,
  device_id uuid not null,
  last_sequence_id bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (company_id, device_id),
  foreign key (company_id, device_id) references public.devices(company_id, id)
);

create index customers_company_name_idx on public.customers(company_id, lower(name)) where deleted_at is null;
create index suppliers_company_name_idx on public.suppliers(company_id, lower(name)) where deleted_at is null;
create index products_company_name_idx on public.products(company_id, lower(name)) where deleted_at is null;
create index sales_company_date_idx on public.sales(company_id, invoice_date desc);
create index sales_customer_idx on public.sales(company_id, customer_id);
create index purchases_company_date_idx on public.purchases(company_id, bill_date desc);
create index purchases_supplier_idx on public.purchases(company_id, supplier_id);
create index payments_company_date_idx on public.payments(company_id, transaction_date desc);
create index expenses_company_date_idx on public.expenses(company_id, expense_date desc);
create index journal_entries_company_date_idx on public.journal_entries(company_id, entry_date desc);
create index journal_lines_account_idx on public.journal_lines(company_id, account_id);
create index stock_movements_product_idx on public.stock_movements(company_id, product_id, created_at desc);
create index sync_events_company_sequence_idx on public.sync_events(company_id, sequence_id);
create index audit_logs_company_created_idx on public.audit_logs(company_id, created_at desc);
create index sync_operations_pending_idx on public.sync_operations(company_id, created_at) where status = 'PENDING';

create or replace function private.is_company_member(p_company_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_members m
    where m.company_id = p_company_id and m.user_id = (select auth.uid()) and m.status = 'ACTIVE'
  );
$$;

create or replace function private.has_company_role(p_company_id uuid, p_roles text[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_members m
    where m.company_id = p_company_id and m.user_id = (select auth.uid())
      and m.status = 'ACTIVE' and m.role = any(p_roles)
  );
$$;

revoke all on function private.is_company_member(uuid) from public, anon;
revoke all on function private.has_company_role(uuid,text[]) from public, anon;
grant execute on function private.is_company_member(uuid) to authenticated;
grant execute on function private.has_company_role(uuid,text[]) to authenticated;

alter table public.profiles enable row level security;
create policy profiles_select_self on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy profiles_insert_self on public.profiles for insert to authenticated with check (id = (select auth.uid()));
create policy profiles_update_self on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

alter table public.companies enable row level security;
create policy companies_select_member on public.companies for select to authenticated using (private.is_company_member(id));
create policy companies_insert_owner on public.companies for insert to authenticated with check (owner_user_id = (select auth.uid()));
create policy companies_update_owner on public.companies for update to authenticated using (private.has_company_role(id, array['OWNER'])) with check (private.has_company_role(id, array['OWNER']));

alter table public.company_members enable row level security;
create policy company_members_select_self_or_admin on public.company_members for select to authenticated using (user_id = (select auth.uid()) or private.has_company_role(company_id, array['OWNER','MANAGER']));

alter table public.devices enable row level security;
create policy devices_select_self_or_admin on public.devices for select to authenticated using ((user_id = (select auth.uid()) and private.is_company_member(company_id)) or private.has_company_role(company_id, array['OWNER','MANAGER']));
create policy devices_insert_self on public.devices for insert to authenticated with check (user_id = (select auth.uid()) and private.is_company_member(company_id));
create policy devices_update_self on public.devices for update to authenticated using (user_id = (select auth.uid()) and revoked_at is null) with check (user_id = (select auth.uid()) and private.is_company_member(company_id));

do $$
declare t text;
begin
  foreach t in array array[
    'company_settings','customers','suppliers','products','warehouses','accounts',
    'document_sequences','sales','sale_items','purchases','purchase_items',
    'payments','expenses','journal_entries','journal_lines','stock_movements',
    'audit_logs','sync_operations','sync_events','sync_cursors'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.is_company_member(company_id))', t || '_select_member', t);
    if t not in ('audit_logs','sync_events','sync_cursors') then
      execute format('create policy %I on public.%I for insert to authenticated with check (private.has_company_role(company_id, array[''OWNER'',''MANAGER'',''STAFF'']))', t || '_insert_staff', t);
      execute format('create policy %I on public.%I for update to authenticated using (private.has_company_role(company_id, array[''OWNER'',''MANAGER''])) with check (private.has_company_role(company_id, array[''OWNER'',''MANAGER'']))', t || '_update_admin', t);
    end if;
  end loop;
end $$;

grant select, insert, update on public.profiles, public.companies, public.company_members, public.devices,
  public.company_settings, public.customers, public.suppliers, public.products, public.warehouses,
  public.accounts, public.document_sequences, public.sales, public.sale_items, public.purchases,
  public.purchase_items, public.payments, public.expenses, public.journal_entries, public.journal_lines,
  public.stock_movements, public.audit_logs, public.sync_operations, public.sync_events, public.sync_cursors
to authenticated;
commit;
