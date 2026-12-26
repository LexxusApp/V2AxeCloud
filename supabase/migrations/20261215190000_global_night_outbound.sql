begin;
create table if not exists public.night_outbound_queue(
 id uuid primary key default gen_random_uuid(),fingerprint text not null unique,
 kind text not null check(kind in ('meta_template','meta_text','evolution_template','evolution_text','sms','receipt_controls','receipt_media','push')),
 recipient text not null,tenant_id uuid,source text not null,payload jsonb not null,tracking jsonb not null default '{}',
 operation_id uuid,actor_id uuid,status text not null default 'pending' check(status in ('pending','processing','sent','failed','unknown','cancelled')),
 available_at timestamptz not null,attempt_id uuid,started_at timestamptz,external_id text,finished_at timestamptz,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create index if not exists night_outbound_pending on public.night_outbound_queue(available_at,created_at) where status='pending';
create index if not exists night_outbound_tenant on public.night_outbound_queue(tenant_id,created_at);
create index if not exists night_outbound_operation on public.night_outbound_queue(operation_id);
alter table public.night_outbound_queue enable row level security;
revoke all on public.night_outbound_queue from public,anon,authenticated;
grant select on public.night_outbound_queue to service_role;
create or replace function public.night_dispatch_active(p_at timestamptz default statement_timestamp()) returns boolean language sql stable set search_path=pg_catalog as $$
 select extract(hour from p_at at time zone 'America/Sao_Paulo')>=22 or extract(hour from p_at at time zone 'America/Sao_Paulo')<8
$$;
create or replace function public.night_next_dispatch(p_at timestamptz default statement_timestamp()) returns timestamptz language sql stable set search_path=pg_catalog as $$
 select (((p_at at time zone 'America/Sao_Paulo')::date + case when extract(hour from p_at at time zone 'America/Sao_Paulo')>=22 then 1 else 0 end)+time '08:00') at time zone 'America/Sao_Paulo'
$$;
create or replace function public.enqueue_night_outbound(p_fingerprint text,p_kind text,p_recipient text,p_tenant uuid,p_source text,p_payload jsonb,p_tracking jsonb,p_operation uuid,p_actor uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare result public.night_outbound_queue%rowtype;
begin
 if p_fingerprint !~ '^[a-f0-9]{64}$' or length(p_recipient) not between 1 and 100 or jsonb_typeof(p_payload)<>'object' then raise exception 'Invalid deferred message'; end if;
 insert into public.night_outbound_queue(fingerprint,kind,recipient,tenant_id,source,payload,tracking,operation_id,actor_id,available_at)
 values(p_fingerprint,p_kind,p_recipient,p_tenant,p_source,p_payload,coalesce(p_tracking,'{}'),p_operation,p_actor,public.night_next_dispatch())
 on conflict(fingerprint) do nothing returning * into result;
 if not found then select * into result from public.night_outbound_queue where fingerprint=p_fingerprint; end if;
 return jsonb_build_object('id',result.id,'availableAt',result.available_at);
end $$;
create or replace function public.claim_night_outbound() returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare result public.night_outbound_queue%rowtype;
begin
 if public.night_dispatch_active() then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended('global-night-outbound-worker',0));
 -- A crashed send has an uncertain outcome and must never be retried automatically.
 update public.night_outbound_queue set status='unknown',updated_at=statement_timestamp()
 where status='processing' and started_at<statement_timestamp()-interval '15 minutes';
 if exists(select 1 from public.night_outbound_queue where status='processing') then return null; end if;
 select * into result from public.night_outbound_queue where status='pending' and available_at<=statement_timestamp() order by available_at,created_at for update skip locked limit 1;
 if not found then return null; end if;
 update public.night_outbound_queue set status='processing',attempt_id=gen_random_uuid(),started_at=statement_timestamp(),updated_at=statement_timestamp() where id=result.id returning * into result;
 return to_jsonb(result);
end $$;
create or replace function public.finish_night_outbound(p_id uuid,p_attempt uuid,p_status text,p_external_id text default null) returns boolean language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if p_status is null or p_status not in ('sent','failed','unknown','cancelled','pending') then raise exception 'Invalid deferred result'; end if;
 update public.night_outbound_queue set status=p_status,external_id=p_external_id,
  available_at=case when p_status='pending' then case when public.night_dispatch_active() then public.night_next_dispatch() else statement_timestamp()+interval '5 minutes' end else available_at end,
  finished_at=case when p_status='pending' then null else statement_timestamp() end,updated_at=statement_timestamp()
 where id=p_id and attempt_id=p_attempt and status='processing';return found;
end $$;
revoke all on function public.enqueue_night_outbound(text,text,text,uuid,text,jsonb,jsonb,uuid,uuid) from public,anon,authenticated;
revoke all on function public.claim_night_outbound() from public,anon,authenticated;
revoke all on function public.finish_night_outbound(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.enqueue_night_outbound(text,text,text,uuid,text,jsonb,jsonb,uuid,uuid),public.claim_night_outbound(),public.finish_night_outbound(uuid,uuid,text,text) to service_role;
notify pgrst,'reload schema';
commit;
