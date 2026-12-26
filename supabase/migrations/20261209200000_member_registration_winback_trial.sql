begin;
create table if not exists public.member_registration_winback_grants(
 tenant_id uuid primary key references public.perfil_lider(id) on delete cascade,
 campaign text not null default 'member_registration_winback_15d_v1',
 phone text not null,message_id text not null,
 activated_at timestamptz not null,expires_at timestamptz not null
);
alter table public.member_registration_winback_grants enable row level security;
revoke all on public.member_registration_winback_grants from public,anon,authenticated;
grant select,insert,update,delete on public.member_registration_winback_grants to service_role;

create or replace function public.member_registration_winback_activate(p_tenant_id uuid,p_phone text,p_message_id text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare house perfil_lider%rowtype; subscription subscriptions%rowtype;
 grant_row member_registration_winback_grants%rowtype; contact text; activated timestamptz:=statement_timestamp(); deadline timestamptz;
begin
 if p_phone is null or p_phone!~'^55[1-9]{2}(9[0-9]{8}|[2-5][0-9]{7})$' or coalesce(length(p_message_id),0)<1 or length(p_message_id)>300 then
  raise exception 'Invalid invitation' using errcode='22023';
 end if;
 select * into house from perfil_lider where id=p_tenant_id for update;
 if not found or house.deleted_at is not null or coalesce(house.is_admin_global,false) or
  (house.tenant_id is not null and house.tenant_id<>house.id) or coalesce(house.nome_terreiro,'') in ('','Meu Terreiro') then
  raise exception 'House unavailable' using errcode='42501';
 end if;
 contact:=regexp_replace(coalesce(house.whatsapp,''),'[^0-9]','','g');
 if length(contact) in (10,11) then contact:='55'||contact;end if;
 if contact~'^55[1-9]{2}[6-9][0-9]{7}$' then contact:=left(contact,4)||'9'||substring(contact from 5);end if;
 if contact<>p_phone then raise exception 'Owner mismatch' using errcode='42501';end if;
 select * into subscription from subscriptions where id=p_tenant_id for update;
 if not found then raise exception 'Subscription unavailable' using errcode='42501';end if;
 select * into grant_row from member_registration_winback_grants where tenant_id=p_tenant_id;
 if found then return jsonb_build_object('applied',false,'reason','already_granted','expiresAt',grant_row.expires_at);end if;
 if house.is_blocked and coalesce(house.access_block_reason,'subscription_expired')<>'subscription_expired' then
  raise exception 'Manual block preserved' using errcode='42501';
 end if;
 -- Never shorten a paid/lifetime subscription or replace an active trial.
 if lower(coalesce(subscription.plan::text,'')) in ('vita','cortesia','vitalicio') or
  (lower(coalesce(subscription.status::text,''))='active' and (subscription.expires_at is null or
   (subscription.expires_at at time zone 'America/Sao_Paulo')::date >= (activated at time zone 'America/Sao_Paulo')::date)) then
  return jsonb_build_object('applied',false,'reason','already_active','expiresAt',subscription.expires_at);
 end if;
 deadline:=activated+interval '15 days';
 update subscriptions set status='active',expires_at=deadline,updated_at=activated where id=p_tenant_id;
 update perfil_lider set is_blocked=false,access_block_reason=null,access_blocked_at=null,updated_at=activated where id=p_tenant_id;
 insert into member_registration_winback_grants(tenant_id,phone,message_id,activated_at,expires_at)
 values(p_tenant_id,p_phone,p_message_id,activated,deadline);
 insert into access_logs(event_type,target_type,target_id,tenant_id,description,metadata)
 values('tenant.trial.reactivated','tenant',p_tenant_id::text,p_tenant_id,'Casa reativada com 15 dias gratuitos pelo convite de autocadastro.',
  jsonb_build_object('campaign','member_registration_winback_15d_v1','days',15,'expiresAt',deadline,'messageId',p_message_id));
 return jsonb_build_object('applied',true,'expiresAt',deadline,'activatedAt',activated);
end $$;
revoke all on function public.member_registration_winback_activate(uuid,text,text) from public,anon,authenticated;
grant execute on function public.member_registration_winback_activate(uuid,text,text) to service_role;
notify pgrst,'reload schema';
commit;
