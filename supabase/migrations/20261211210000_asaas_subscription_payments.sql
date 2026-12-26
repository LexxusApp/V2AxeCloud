-- A payment may arrive through polling and webhook concurrently, or be replayed
-- after another renewal. Keep a permanent receipt and extend access atomically.
create table if not exists public.asaas_checkout_attempts (
  request_id uuid primary key,
  tenant_id uuid not null references public.subscriptions(id),
  external_reference text not null unique,
  charge_id text,
  created_at timestamptz not null default now()
);
alter table public.asaas_checkout_attempts enable row level security;
revoke all on public.asaas_checkout_attempts from anon, authenticated;
grant all on public.asaas_checkout_attempts to service_role;

create table if not exists public.asaas_subscription_receipts (
  payment_id text primary key,
  tenant_id uuid not null references public.subscriptions(id),
  billing_cycle text not null check (billing_cycle in ('monthly', 'annual')),
  amount_cents integer not null check (amount_cents > 0),
  payment_method text not null check (payment_method in ('pix', 'card')),
  applied_at timestamptz not null default now()
);
alter table public.asaas_subscription_receipts enable row level security;
revoke all on public.asaas_subscription_receipts from anon, authenticated;

create or replace function public.apply_asaas_subscription_payment(
  p_payment_id text, p_tenant_id uuid, p_billing_cycle text,
  p_amount_cents integer, p_payment_method text
) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare inserted_id text;
begin
  if p_payment_id !~ '^pay_[A-Za-z0-9_]+$' or
     p_billing_cycle not in ('monthly', 'annual') or
     p_payment_method not in ('pix', 'card') or p_amount_cents <= 0 then
    raise exception 'Invalid Asaas payment';
  end if;
  perform 1 from public.subscriptions where id = p_tenant_id for update;
  if not found then raise exception 'Subscription not found'; end if;
  insert into public.asaas_subscription_receipts(payment_id, tenant_id, billing_cycle, amount_cents, payment_method)
    values (p_payment_id, p_tenant_id, p_billing_cycle, p_amount_cents, p_payment_method)
    on conflict (payment_id) do nothing returning payment_id into inserted_id;
  if inserted_id is null then return false; end if;
  update public.subscriptions set
    status = 'active', plan = coalesce(plan, 'premium'),
    expires_at = greatest(coalesce(expires_at, now()), now()) +
      case when p_billing_cycle = 'annual' then interval '365 days' else interval '30 days' end,
    billing_cycle = p_billing_cycle,
    pending_billing_cycle = case when efi_charge_id in ('asaas:' || p_payment_id, 'pix:' || p_payment_id)
      then null else pending_billing_cycle end,
    efi_charge_id = case when p_payment_method = 'pix' then 'pix:' else 'asaas:' end || p_payment_id,
    last_activated_charge_id = case when p_payment_method = 'pix' then 'pix:' else 'asaas:' end || p_payment_id,
    payment_provider = 'asaas_' || p_payment_method, pending_since = null, updated_at = now()
    where id = p_tenant_id;
  update public.perfil_lider set is_blocked = false, access_block_reason = null,
    access_blocked_at = null, updated_at = now()
    where id = p_tenant_id and access_block_reason = 'subscription_expired';
  update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"is_trial":false}'::jsonb
    where id = p_tenant_id and raw_user_meta_data->>'is_trial' = 'true';
  return true;
end;
$$;
revoke all on function public.apply_asaas_subscription_payment(text, uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.apply_asaas_subscription_payment(text, uuid, text, integer, text) to service_role;
notify pgrst, 'reload schema';
