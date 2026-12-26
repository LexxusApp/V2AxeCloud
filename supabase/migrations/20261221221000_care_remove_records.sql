begin;
set local lock_timeout='3s';
set local statement_timeout='30s';

-- Extend the existing versioned mutation and keep its permission and audit checks.
do $migration$
declare
  definition text := pg_get_functiondef('public.care_mutate(uuid,uuid,uuid,text,jsonb,uuid)'::regprocedure);
begin
  if position('Exclusão exige cadastro arquivado' in definition)>0 then return; end if;
  if position('when ''person.save'' then' in definition)=0
     or position('when ''identity.link'' then' in definition)=0
     or position('when ''service.save'' then' in definition)=0
     or position('when ''settings.save'' then' in definition)=0 then
    raise exception 'Care mutation anchors changed';
  end if;
  definition := replace(definition, 'when ''person.save'' then', $person$
 when 'person.save' then
  if i->>'status_change' = 'delete' then
   if p_actor is distinct from p_tenant then raise exception 'A exclusão é exclusiva do titular' using errcode='42501'; end if;
   if i->'confirm_status' is distinct from 'true'::jsonb then raise exception 'Confirme a exclusão do cadastro' using errcode='22023'; end if;
   select * into person from public.care_people where id=(i->>'id')::uuid and tenant_id=p_tenant for update;
   if not found or person.version is distinct from (i->>'version')::int then raise exception 'Cadastro atualizado' using errcode='23505'; end if;
   rid := person.id;
   if person.active then raise exception 'Exclusão exige cadastro arquivado' using errcode='22023'; end if;
   if exists(select 1 from public.care_appointments where tenant_id=p_tenant and person_id=rid)
      or exists(select 1 from public.care_notes where tenant_id=p_tenant and person_id=rid)
      or exists(select 1 from public.care_quotes where tenant_id=p_tenant and person_id=rid)
      or exists(select 1 from public.care_charges where tenant_id=p_tenant and person_id=rid)
      or exists(select 1 from public.care_legacy_imports where tenant_id=p_tenant and kind='person' and care_id=rid) then
     raise exception 'Este cadastro tem histórico vinculado e precisa permanecer arquivado.' using errcode='22023';
   end if;
   delete from public.care_otp where tenant_id=p_tenant and phone in
     (select phone from public.care_identities where tenant_id=p_tenant and person_id=rid);
   delete from public.care_sessions where tenant_id=p_tenant and person_id=rid;
   delete from public.care_identities where tenant_id=p_tenant and person_id=rid;
   delete from public.care_people where tenant_id=p_tenant and id=rid;
   r:=jsonb_build_object('id',rid,'deleted',true);
  else
$person$);
  definition := replace(definition, 'when ''identity.link'' then', 'end if; when ''identity.link'' then');
  definition := replace(definition, 'when ''service.save'' then', $service$
 when 'service.save' then
  if i->>'status_change' in ('archive','restore') then
   if i->'confirm_status' is distinct from 'true'::jsonb then raise exception 'Confirme a alteração do trabalho' using errcode='22023'; end if;
   update public.care_services
      set active=(i->>'status_change'='restore'), version=version+1, updated_at=now()
    where tenant_id=p_tenant and id=(i->>'id')::uuid and version=(i->>'version')::int
    returning id into rid;
   if rid is null then raise exception 'Trabalho atualizado' using errcode='23505'; end if;
   r:=jsonb_build_object('id',rid);
  else
$service$);
  definition := replace(definition, 'when ''settings.save'' then', 'end if; when ''settings.save'' then');
  execute definition;
end $migration$;
commit;
