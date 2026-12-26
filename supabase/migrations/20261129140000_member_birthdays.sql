begin;
alter table public.filhos_de_santo add column if not exists display_birthday boolean not null default true;
alter table public.filhos_de_santo add column if not exists receive_birthday_greetings boolean not null default true;

create table if not exists public.birthday_deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  occurrence_date date not null,
  recipient_key text not null,
  recipient_user_id uuid,
  subject_id uuid references public.filhos_de_santo(id) on delete cascade,
  channel text not null check(channel in ('in_app','push','whatsapp')),
  event_kind text not null check(event_kind in ('birthday','birthday_summary')),
  status text not null default 'pending' check(status in ('pending','processing','sent','failed','unknown','skipped')),
  claim_token uuid,
  claimed_at timestamptz,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  provider_id text,
  error text,
  payload jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(tenant_id,occurrence_date,recipient_key,channel,event_kind)
);
create index if not exists birthday_deliveries_inbox_idx on public.birthday_deliveries(recipient_user_id,tenant_id,created_at desc) where channel='in_app' and status='sent';
alter table public.birthday_deliveries enable row level security;
revoke all on public.birthday_deliveries from public,anon,authenticated;
grant select,insert,update,delete on public.birthday_deliveries to service_role;

-- One claimant per event/channel. External sends with expired claims become
-- unknown, because a network timeout can occur after the provider accepts.
create or replace function public.claim_birthday_delivery(p_event jsonb)
returns setof public.birthday_deliveries
language plpgsql security definer set search_path=public as $$
declare r public.birthday_deliveries; local_now timestamp := now() at time zone 'America/Sao_Paulo';
begin
  if (p_event->>'occurrence_date')::date<>local_now::date or local_now::time<time '09:00' or local_now::time>=time '20:00' then return;end if;
  insert into public.birthday_deliveries(tenant_id,occurrence_date,recipient_key,recipient_user_id,subject_id,channel,event_kind,payload)
  values((p_event->>'tenant_id')::uuid,(p_event->>'occurrence_date')::date,p_event->>'recipient_key',nullif(p_event->>'recipient_user_id','')::uuid,nullif(p_event->>'subject_id','')::uuid,p_event->>'channel',p_event->>'event_kind',coalesce(p_event->'payload','{}'::jsonb))
  on conflict(tenant_id,occurrence_date,recipient_key,channel,event_kind) do nothing;
  select * into r from public.birthday_deliveries where tenant_id=(p_event->>'tenant_id')::uuid and occurrence_date=(p_event->>'occurrence_date')::date and recipient_key=p_event->>'recipient_key' and channel=p_event->>'channel' and event_kind=p_event->>'event_kind' for update;
  if r.status='processing' and r.claimed_at<now()-interval '10 minutes' then
    if r.channel<>'in_app' then
      update public.birthday_deliveries set status='unknown',error='Envio sem confirmação; confira o provedor antes de repetir.',updated_at=now() where id=r.id;return;
    end if;
  elsif r.status='processing' then return;
  end if;
  if r.status not in ('pending','failed','processing') or r.next_attempt_at>now() or r.attempts>=48 then return;end if;
  return query update public.birthday_deliveries set status='processing',claim_token=gen_random_uuid(),claimed_at=now(),attempts=attempts+1,payload=coalesce(p_event->'payload','{}'::jsonb),updated_at=now() where id=r.id returning *;
end $$;
create or replace function public.finish_birthday_delivery(p_id uuid,p_token uuid,p_status text,p_provider_id text default null,p_error text default null)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if p_status not in ('sent','failed','unknown','skipped') then raise exception 'Invalid delivery state';end if;
  update public.birthday_deliveries set status=p_status,provider_id=p_provider_id,error=left(p_error,500),next_attempt_at=now()+interval '15 minutes',updated_at=now()
    where id=p_id and claim_token=p_token and status='processing';
  return found;
end $$;
revoke all on function public.claim_birthday_delivery(jsonb) from public,anon,authenticated;
revoke all on function public.finish_birthday_delivery(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.claim_birthday_delivery(jsonb) to service_role;
grant execute on function public.finish_birthday_delivery(uuid,uuid,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
