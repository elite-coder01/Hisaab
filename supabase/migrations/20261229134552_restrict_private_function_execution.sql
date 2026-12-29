begin;
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_company_member(uuid) to authenticated;
grant execute on function private.has_company_role(uuid, text[]) to authenticated;
commit;