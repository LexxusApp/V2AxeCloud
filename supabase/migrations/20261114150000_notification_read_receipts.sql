begin;

create table if not exists public.notification_read_receipts (
  user_id uuid not null references auth.users(id) on delete cascade,
  tenant_id uuid not null,
  notification_key text not null,
  read_at timestamptz not null default now(),
  primary key (user_id, tenant_id, notification_key)
);

alter table public.notification_read_receipts enable row level security;
revoke all on public.notification_read_receipts from anon, authenticated;
grant select on public.notification_read_receipts to authenticated;
grant all on public.notification_read_receipts to service_role;

drop policy if exists notification_reads_self on public.notification_read_receipts;
create policy notification_reads_self on public.notification_read_receipts
  for select to authenticated using (user_id = (select auth.uid()));

commit;
