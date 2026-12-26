begin;
-- Align the legacy manager OTP table with the service-only member recovery table.
-- RLS already denies browser reads; also remove the legacy broad table grants.
alter table public.password_reset_whatsapp_otp enable row level security;
revoke all on public.password_reset_whatsapp_otp from public,anon,authenticated;
grant select,insert,update,delete on public.password_reset_whatsapp_otp to service_role;
notify pgrst,'reload schema';
commit;
