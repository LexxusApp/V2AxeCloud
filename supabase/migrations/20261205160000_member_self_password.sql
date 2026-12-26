-- Only members who change their own password stop accepting the legacy six-digit credential.
-- Existing members keep their current login and session. The credential table remains server-only.
begin;
alter table public.member_access_passwords
  add column if not exists legacy_login_disabled boolean not null default false;
comment on column public.member_access_passwords.legacy_login_disabled is
  'True after a member changes their own password; reject the old six-digit login for this member only.';
notify pgrst, 'reload schema';
commit;
