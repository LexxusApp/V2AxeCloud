begin;
set local lock_timeout='5s';
create table public.mp_monthly_connections (
 tenant_id uuid primary key check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'),
 owner_id uuid not null, collector_id text not null, credentials text not null,
 active boolean not null default true, expires_at timestamptz not null,
 refresh_lock uuid, refresh_until timestamptz, updated_at timestamptz not null default now()
);
create table public.mp_monthly_oauth (
 state_hash text primary key, cookie_hash text not null, tenant_id uuid not null
 check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'),owner_id uuid not null,
 verifier text not null,expires_at timestamptz not null
);
create table public.mp_monthly_payments (
 id uuid primary key, tenant_id uuid not null references public.mp_monthly_connections(tenant_id),
 debt_id uuid not null references public.financeiro(id), filho_id uuid not null,
 collector_id text not null, amount_cents integer not null check(amount_cents>0),
 method text not null check(method in ('pix','card')),request_hash text not null,
 provider_id text unique, status text not null default 'creating',
 pix_code text, pix_image text, expires_at timestamptz, paid_at timestamptz, challenge jsonb,
 settled boolean not null default false, needs_review boolean not null default false,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create unique index mp_monthly_one_open_debt on public.mp_monthly_payments(debt_id)
 where status not in ('rejected','cancelled','refunded','charged_back');
alter table public.mp_monthly_connections enable row level security;
alter table public.mp_monthly_oauth enable row level security;
alter table public.mp_monthly_payments enable row level security;
revoke all on public.mp_monthly_connections,public.mp_monthly_oauth,public.mp_monthly_payments from public,anon,authenticated;
grant all on public.mp_monthly_connections,public.mp_monthly_oauth,public.mp_monthly_payments to service_role;

create function public.reserve_mp_monthly(p_id uuid,p_tenant uuid,p_debt uuid,p_method text,p_hash text,p_expected integer)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare f public.financeiro;c public.mp_monthly_connections;p public.mp_monthly_payments; amount numeric;
begin
 if p_tenant is distinct from 'fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid or p_id is null
  or p_method not in ('pix','card') or length(p_hash)<>64 then raise exception 'Solicitação inválida';end if;
 select * into c from public.mp_monthly_connections where tenant_id=p_tenant and active for update;
 if not found then raise exception 'Conta recebedora indisponível';end if;
 select * into f from public.financeiro where id=p_debt and tenant_id=p_tenant for update;
 if not found or f.categoria is distinct from 'Mensalidade' or f.tipo is distinct from 'entrada' or f.filho_id is null
  then raise exception 'Mensalidade inválida';end if;
 select * into p from public.mp_monthly_payments where id=p_id;
 if found then
  if p.tenant_id<>p_tenant or p.debt_id<>p_debt or p.request_hash<>p_hash or p.method<>p_method
   then raise exception 'Tentativa reutilizada com dados diferentes';end if;
  return to_jsonb(p);
 end if;
 if coalesce(f.status,'') not in ('pendente','pending','atrasado','overdue') then raise exception 'Mensalidade não está em aberto';end if;
 select * into p from public.mp_monthly_payments where debt_id=p_debt
  and status not in ('rejected','cancelled','refunded','charged_back');
 if found then return to_jsonb(p);end if;
 amount:=public.valor_mensalidade_na_data(f.valor,f.data_vencimento,f.mensalidade_multa,(now() at time zone 'America/Sao_Paulo')::date);
 if amount is null or amount<=0 or amount>21474836.47 or amount*100<>trunc(amount*100) or p_expected is distinct from (amount*100)::integer then raise exception 'Valor alterado; atualize a mensalidade';end if;
 insert into public.mp_monthly_payments(id,tenant_id,debt_id,filho_id,collector_id,amount_cents,method,request_hash)
 values(p_id,p_tenant,p_debt,f.filho_id,c.collector_id,(amount*100)::integer,p_method,p_hash) returning * into p;
 return to_jsonb(p);
end $$;

-- Called only after GET /v1/payments/:id using the connected seller's token.
create function public.sync_mp_monthly(p_id uuid,p_provider text,p_collector text,p_amount integer,p_currency text,
 p_status text,p_paid_at timestamptz,p_updated_at timestamptz,p_refunded integer default 0)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare p public.mp_monthly_payments;f public.financeiro; paid date; amount numeric;
begin
 select * into p from public.mp_monthly_payments where id=p_id for update;
 if not found or p.tenant_id<>'fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid or p_collector is distinct from p.collector_id
  or p_amount is distinct from p.amount_cents or p_currency is distinct from 'BRL'
  or p_provider !~ '^[0-9]+$' or p.provider_id is not null and p.provider_id<>p_provider
  or p_status not in ('pending','in_process','authorized','in_mediation','approved','rejected','cancelled','refunded','charged_back')
  or p_updated_at is null or p_refunded is null or p_refunded<0 or p_refunded>p_amount then raise exception 'Confirmação bancária inválida';end if;
 -- Ignore stale provider events. Reconciliation is always based on provider timestamps.
 if p.provider_id is not null and p_updated_at<p.updated_at then return to_jsonb(p);end if;
 if p_status='approved' and not p.settled and p_refunded=0 then
  if p_paid_at is null or p_paid_at>now()+interval '5 minutes' then raise exception 'Data inválida';end if;
  paid:=(p_paid_at at time zone 'America/Sao_Paulo')::date;
  select * into f from public.financeiro where id=p.debt_id and tenant_id=p.tenant_id for update;
  amount:=public.valor_mensalidade_na_data(f.valor,f.data_vencimento,f.mensalidade_multa,paid);
  if not found or f.filho_id is distinct from p.filho_id or f.categoria is distinct from 'Mensalidade'
   or f.tipo is distinct from 'entrada' or coalesce(f.status,'') not in ('pendente','pending','atrasado','overdue')
   or amount is distinct from p_amount::numeric/100 then
   p.needs_review:=true;
  else
   update public.financeiro set status='pago',valor=p_amount::numeric/100,data_pagamento=paid,
    data_vencimento=coalesce(data_vencimento,data),data=paid,lancamento_manual=false where id=f.id;
   p.settled:=true;
  end if;
 end if;
 if p_status in ('refunded','charged_back','in_mediation') or p_refunded>0 then p.needs_review:=true;end if;
 update public.mp_monthly_payments set provider_id=p_provider,status=p_status,paid_at=p_paid_at,
  updated_at=p_updated_at,settled=p.settled,needs_review=p.needs_review where id=p_id returning * into p;
 return to_jsonb(p);
end $$;
revoke all on function public.reserve_mp_monthly(uuid,uuid,uuid,text,text,integer) from public,anon,authenticated;
revoke all on function public.sync_mp_monthly(uuid,text,text,integer,text,text,timestamptz,timestamptz,integer) from public,anon,authenticated;
grant execute on function public.reserve_mp_monthly(uuid,uuid,uuid,text,text,integer) to service_role;
grant execute on function public.sync_mp_monthly(uuid,text,text,integer,text,text,timestamptz,timestamptz,integer) to service_role;
commit;
