begin;
revoke all privileges on public.payment_allocations from public, anon, authenticated;
grant select, insert, update on public.payment_allocations to authenticated;
commit;
