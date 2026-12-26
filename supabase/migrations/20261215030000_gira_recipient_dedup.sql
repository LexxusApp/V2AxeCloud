begin;
create table if not exists public.gira_whatsapp_recipient_reservations (
 tenant_id uuid not null,
 event_id uuid not null,
 recipient_phone text not null check(recipient_phone ~ '^[1-9][0-9]{7,14}$'),
 dispatch_day date not null,
 member_id uuid,
 attempt_id uuid not null unique,
 status text not null check(status in ('reserved','accepted','unknown','rejected')),
 external_id text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key(tenant_id,event_id,recipient_phone,dispatch_day)
);
alter table public.gira_whatsapp_recipient_reservations enable row level security;
revoke all on public.gira_whatsapp_recipient_reservations from public,anon,authenticated;
grant select on public.gira_whatsapp_recipient_reservations to service_role;

-- Seed recent successful deliveries, including messages whose old audit formatter
-- omitted event_id. Match their complete event label, never a loose title search.
insert into public.gira_whatsapp_recipient_reservations
 (tenant_id,event_id,recipient_phone,dispatch_day,member_id,attempt_id,status,external_id,created_at,updated_at)
select w.tenant_id,e.id,public.member_registration_phone_identity(w.telefone),
 (w.created_at at time zone 'America/Sao_Paulo')::date,
 (array_agg(w.filho_id order by w.created_at))[1],gen_random_uuid(),'accepted',
 (array_agg(w.external_id order by w.created_at))[1],min(w.created_at),max(w.created_at)
from public.whatsapp_logs w join public.calendario_axe e
 on (e.tenant_id=w.tenant_id or e.lider_id=w.tenant_id)
 and (strpos(w.mensagem,'[event_id:'||e.id::text||']')>0
 or starts_with(w.mensagem,'Gira (corrente): '||trim(e.titulo)||' — '||to_char(e.data::date,'DD/MM/YYYY')||' '||e.hora::text))
where w.tipo='aviso_gira' and w.status in ('sent','delivered','read')
 and w.created_at>statement_timestamp()-interval '2 days'
 and public.member_registration_phone_identity(w.telefone) ~ '^[1-9][0-9]{7,14}$'
group by w.tenant_id,e.id,public.member_registration_phone_identity(w.telefone),(w.created_at at time zone 'America/Sao_Paulo')::date
on conflict(tenant_id,event_id,recipient_phone,dispatch_day) do nothing;

create or replace function public.claim_gira_whatsapp_recipient(p_tenant uuid,p_event uuid,p_phone text,p_member uuid,p_attempt uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare phone text:=public.member_registration_phone_identity(p_phone);
 today date:=(statement_timestamp() at time zone 'America/Sao_Paulo')::date;
 existing public.gira_whatsapp_recipient_reservations%rowtype;
begin
 if p_tenant is null or p_event is null or p_attempt is null or phone is null or phone !~ '^[1-9][0-9]{7,14}$' then
  raise exception 'Invalid gira reservation' using errcode='22023';
 end if;
 if not exists(select 1 from public.calendario_axe e join public.perfil_lider p on p.id=p_tenant
   where e.id=p_event and (e.tenant_id=p_tenant or e.lider_id=p_tenant)
   and not coalesce(p.is_blocked,false) and p.deleted_at is null) then
  raise exception 'Gira unavailable for this house' using errcode='42501';
 end if;
 if p_member is not null and not exists(select 1 from public.filhos_de_santo f where f.id=p_member
   and (f.tenant_id=p_tenant or f.lider_id=p_tenant)) then
  raise exception 'Member unavailable for this house' using errcode='42501';
 end if;
 -- Serializes callers across API workers, providers and midnight in Brasília.
 perform pg_advisory_xact_lock(hashtextextended('gira-recipient:'||p_tenant::text||':'||p_event::text||':'||phone,0));
 select * into existing from public.gira_whatsapp_recipient_reservations
 where tenant_id=p_tenant and event_id=p_event and recipient_phone=phone and status<>'rejected'
 and (dispatch_day=today or updated_at>statement_timestamp()-interval '15 minutes')
 order by updated_at desc limit 1;
 if found then return jsonb_build_object('claimed',false,'status',existing.status); end if;
 insert into public.gira_whatsapp_recipient_reservations(tenant_id,event_id,recipient_phone,dispatch_day,member_id,attempt_id,status)
 values(p_tenant,p_event,phone,today,p_member,p_attempt,'reserved')
 on conflict(tenant_id,event_id,recipient_phone,dispatch_day) do update
 set attempt_id=excluded.attempt_id,member_id=excluded.member_id,status='reserved',external_id=null,updated_at=statement_timestamp()
 where gira_whatsapp_recipient_reservations.status='rejected';
 if not found then return jsonb_build_object('claimed',false,'status','reserved'); end if;
 return jsonb_build_object('claimed',true);
end $$;

create or replace function public.finish_gira_whatsapp_recipient(p_attempt uuid,p_status text,p_external_id text default null)
returns boolean language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if p_status is null or p_status not in ('accepted','unknown','rejected')
  or (p_status='accepted' and nullif(trim(p_external_id),'') is null)
  or (p_status='rejected' and p_external_id is not null) then
  raise exception 'Invalid gira result' using errcode='22023';
 end if;
 update public.gira_whatsapp_recipient_reservations set status=p_status,external_id=p_external_id,updated_at=statement_timestamp()
 where attempt_id=p_attempt and status='reserved';
 return found;
end $$;
revoke all on function public.claim_gira_whatsapp_recipient(uuid,uuid,text,uuid,uuid) from public,anon,authenticated;
revoke all on function public.finish_gira_whatsapp_recipient(uuid,text,text) from public,anon,authenticated;
grant execute on function public.claim_gira_whatsapp_recipient(uuid,uuid,text,uuid,uuid) to service_role;
grant execute on function public.finish_gira_whatsapp_recipient(uuid,text,text) to service_role;
notify pgrst,'reload schema';
commit;
