begin;
-- Cover every write path, including direct authorized writes and self-registration.
create unique index if not exists access_logs_member_creation_unique
 on public.access_logs(event_type,target_type,target_id)
 where event_type='filho.created' and target_type='filho';

create or replace function public.record_member_creation_audit(p_member_id uuid,p_reconstructed boolean default false)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare member_row filhos_de_santo%rowtype; verification member_registration_verifications%rowtype;
 house_id uuid; house_name text; actor uuid; origin text; event_id uuid; label text;
begin
 select * into member_row from filhos_de_santo where id=p_member_id;
 if not found then return null; end if;
 house_id:=coalesce(member_row.tenant_id,member_row.lider_id);
 select nome_terreiro into house_name from perfil_lider where id=house_id;
 select * into verification from member_registration_verifications where member_id=member_row.id;
 origin:=case when verification.member_id is not null then 'self_registration' else 'member_registry' end;
 actor:=case when coalesce(p_reconstructed,false) then null else auth.uid() end;
 label:=case when origin='self_registration' then 'Membro cadastrado pelo link ('||verification.channel||'): ' else 'Membro cadastrado: ' end;
 insert into access_logs(created_at,event_type,user_id,target_type,target_id,description,tenant_id,metadata)
 values(coalesce(member_row.created_at,now()),'filho.created',actor,'filho',member_row.id::text,
   left(label||member_row.nome||coalesce(' — '||house_name,'')||case when coalesce(p_reconstructed,false) then ' (histórico recuperado)' else '' end,500),
   house_id,jsonb_build_object('source',origin,'memberName',member_row.nome,'houseName',house_name,
     'verificationChannel',verification.channel,'reconstructed',coalesce(p_reconstructed,false),'registeredAt',member_row.created_at))
 on conflict(event_type,target_type,target_id) where event_type='filho.created' and target_type='filho' do nothing
 returning id into event_id;
 return event_id;
end $$;
revoke all on function public.record_member_creation_audit(uuid,boolean) from public,anon,authenticated;
grant execute on function public.record_member_creation_audit(uuid,boolean) to service_role;

create or replace function public.member_creation_audit_trigger()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform record_member_creation_audit(new.id,false);
 return null;
end $$;
revoke all on function public.member_creation_audit_trigger() from public,anon,authenticated;
-- Defer until commit so the verification inserted later by the registration RPC
-- is available. Member, password, owner bell notice and audit commit together.
drop trigger if exists member_creation_audit on public.filhos_de_santo;
create constraint trigger member_creation_audit after insert on public.filhos_de_santo
 deferrable initially deferred for each row execute function public.member_creation_audit_trigger();
notify pgrst, 'reload schema';
commit;
