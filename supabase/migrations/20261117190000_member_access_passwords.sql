-- Optional member credentials, independent of CPF. No existing user/session is modified.
create table if not exists public.member_access_passwords (
  filho_id uuid primary key references public.filhos_de_santo(id) on delete cascade,
  password_hash text not null check (password_hash ~ '^[a-f0-9]{32}:[a-f0-9]{128}$'),
  updated_at timestamptz not null default now()
);
alter table public.member_access_passwords enable row level security;
revoke all on public.member_access_passwords from public, anon, authenticated;
grant select, insert, update, delete on public.member_access_passwords to service_role;

create or replace function public.find_members_for_password_login(p_identifier text)
returns table (id uuid, nome text, user_id uuid, email text, whatsapp_phone text,
  telefone text, data_entrada date, tenant_id uuid, lider_id uuid)
language sql stable security definer set search_path = public as $$
  select f.id, f.nome::text, f.user_id, f.email::text, f.whatsapp_phone::text, to_jsonb(f)->>'telefone',
    f.data_entrada::date, f.tenant_id, f.lider_id
  from public.filhos_de_santo f
  where
    (position('@' in trim(p_identifier)) > 0 and lower(trim(f.email)) = lower(trim(p_identifier)))
    or (trim(p_identifier) ~ '^[0-9 ()+.-]{10,25}$' and (
      right(regexp_replace(coalesce(f.whatsapp_phone,''),'[^0-9]','','g'), 8)
        = right(regexp_replace(p_identifier,'[^0-9]','','g'),8)
      or right(regexp_replace(coalesce(to_jsonb(f)->>'telefone',''),'[^0-9]','','g'),8)
        = right(regexp_replace(p_identifier,'[^0-9]','','g'),8)))
    or (upper(regexp_replace(trim(p_identifier),'-','','g')) ~ '^AXC[0-9]{4}[A-F0-9]{4}$'
      and left(replace(f.id::text,'-',''),4) = lower(right(trim(p_identifier),4)))
    or (replace(trim(p_identifier),'-','') ~* '^[a-f0-9]{12,32}$'
      and replace(f.id::text,'-','') like lower(replace(trim(p_identifier),'-','')) || '%')
  limit 21;
$$;
revoke all on function public.find_members_for_password_login(text) from public, anon, authenticated;
grant execute on function public.find_members_for_password_login(text) to service_role;
notify pgrst, 'reload schema';
