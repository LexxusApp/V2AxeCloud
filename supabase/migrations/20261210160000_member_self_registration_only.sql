-- Deny old authenticated clients that insert directly through PostgREST.
-- Existing records and their update/select/delete policies are preserved.
-- Verified enrollment runs in the existing service-only SECURITY DEFINER transaction.
alter table public.filhos_de_santo enable row level security;
drop policy if exists member_verified_self_registration_only on public.filhos_de_santo;
create policy member_verified_self_registration_only
  on public.filhos_de_santo as restrictive
  for insert to anon, authenticated
  with check (false);

comment on policy member_verified_self_registration_only on public.filhos_de_santo is
  'New members must complete the verified self-registration flow. Direct client inserts are retired.';
notify pgrst, 'reload schema';
