begin;
set local lock_timeout='3s';
set local statement_timeout='60s';

alter table public.care_notes add column if not exists occurred_at timestamptz;
update public.care_notes set occurred_at=created_at where occurred_at is null;
alter table public.care_notes alter column occurred_at set default now(),alter column occurred_at set not null;
alter table public.care_notes add column if not exists encounter_type text not null default 'Consulta' check(encounter_type in ('Consulta','Búzios','Atendimento com entidade','Outro'));
alter table public.care_appointments add column if not exists walk_in boolean not null default false;
alter table public.care_quotes add column if not exists acceptance_method text check(acceptance_method in ('portal','presencial'));
alter table public.care_quotes add column if not exists accepted_by_actor uuid;
alter table public.care_quotes add column if not exists acceptance_note text check(length(acceptance_note)<=500);

-- Extend the installed transaction, retaining the live guards, stock locks,
-- receipt rules and idempotency. Abort if its reviewed anchors have changed.
do $migration$
declare ddl text;needle text;replacement text;
begin
 select pg_get_functiondef('public.care_mutate(uuid,uuid,uuid,text,jsonb,uuid)'::regprocedure) into ddl;
 if position('when ''encounter.register'' then' in ddl)>0 then return;end if;
 needle:='case when p_action=''note.save'' then ''care_records''';
 if position(needle in ddl)=0 then raise exception 'Care permission anchor changed';end if;
 ddl:=replace(ddl,needle,'case when p_action in (''note.save'',''encounter.register'') then ''care_records''');
 needle:='when ''note.save'' then';
 if position(needle in ddl)=0 then raise exception 'Care note anchor changed';end if;
 replacement:=$branch$when 'encounter.register' then
  pid:=(i->>'person_id')::uuid;aid:=nullif(i->>'appointment_id','')::uuid;
  if p_actor is null or p_person is not null or not exists(select 1 from public.care_people where id=pid and tenant_id=p_tenant and active) then raise exception 'Consulente indisponível' using errcode='42501';end if;
  t0:=(i->>'occurred_at')::timestamptz;amount:=coalesce(nullif(i->>'amount_cents','')::bigint,0);
  if t0 is null or not isfinite(t0) or t0>now()+interval '5 minutes' or coalesce(i->>'encounter_type','') not in ('Consulta','Búzios','Atendimento com entidade','Outro') or amount<0 or amount>99999999999 then raise exception 'Confira a data, o tipo e o valor do atendimento' using errcode='22023';end if;
  if amount>0 and not can_finance then raise exception 'Valor do atendimento exige autorização financeira' using errcode='42501';end if;
  if aid is not null then
   select * into ap from public.care_appointments where id=aid and tenant_id=p_tenant and person_id=pid for update;
   if not found or ap.quote_id is not null or ap.status in ('cancelled','no_show') then raise exception 'Agendamento não disponível para este registro' using errcode='22023';end if;
   if amount>0 then raise exception 'Use a cobrança já vinculada ao agendamento' using errcode='22023';end if;
  else
   insert into public.care_appointments(tenant_id,person_id,starts_at,ends_at,status,walk_in) values(p_tenant,pid,t0,t0+interval '1 minute','completed',true) returning id into aid;
   cid:=public.care_charge_create(p_tenant,pid,aid,null,amount);
  end if;
  insert into public.care_notes(tenant_id,person_id,appointment_id,occurred_at,encounter_type,entity,private_notes,guidance,suggested_work,shared,author_id)
  values(p_tenant,pid,aid,t0,i->>'encounter_type',coalesce(i->>'entity',''),coalesce(i->>'private_notes',''),coalesce(i->>'guidance',''),coalesce(i->>'suggested_work',''),coalesce((i->>'shared')::boolean,false),p_actor) returning id into rid;
  r:=jsonb_build_object('id',rid,'appointment_id',aid,'charge_id',cid);
 when 'note.save' then$branch$;
 ddl:=replace(ddl,needle,replacement);
 needle:='when ''quote.send'',''quote.approve'',''quote.reject'',''quote.cancel'',''quote.start'',''quote.complete'' then';
 if position(needle in ddl)=0 then raise exception 'Care quote anchor changed';end if;
 ddl:=replace(ddl,needle,'when ''quote.send'',''quote.approve'',''quote.accept_in_person'',''quote.reject'',''quote.cancel'',''quote.start'',''quote.complete'' then');
 needle:='elsif p_action in (''quote.approve'',''quote.reject'') then';
 if position(needle in ddl)=0 then raise exception 'Care acceptance anchor changed';end if;
 ddl:=replace(ddl,needle,'elsif p_action in (''quote.approve'',''quote.accept_in_person'',''quote.reject'') then');
 needle:='if q.status<>''sent'' or q.expires_at<=now() then raise exception ''Orçamento expirou ou foi atualizado'' using errcode=''23505'';end if;';
 if position(needle in ddl)=0 then raise exception 'Care version anchor changed';end if;
 ddl:=replace(ddl,needle,$accept$if (q.status<>'sent' and not(p_action='quote.accept_in_person' and q.status='draft')) or q.expires_at<=now() then raise exception 'Orçamento expirou ou foi atualizado' using errcode='23505';end if;
   if p_action='quote.accept_in_person' and (p_actor is null or p_person is not null or coalesce((i->>'consent_confirmed')::boolean,false)=false or length(btrim(coalesce(i->>'acceptance_note',''))) not between 3 and 500) then raise exception 'Confirme o aceite presencial desta versão e informe como foi autorizado' using errcode='22023';end if;$accept$);
 needle:='if p_action=''quote.approve'' then';
 if position(needle in ddl)=0 then raise exception 'Care reserve anchor changed';end if;
 ddl:=replace(ddl,needle,'if p_action in (''quote.approve'',''quote.accept_in_person'') then');
 needle:='update public.care_quotes set status=''approved'',accepted_at=now() where id=q.id;';
 if position(needle in ddl)=0 then raise exception 'Care approval audit anchor changed';end if;
 ddl:=replace(ddl,needle,'update public.care_quotes set status=''approved'',accepted_at=now(),acceptance_method=case when p_action=''quote.accept_in_person'' then ''presencial'' else ''portal'' end,accepted_by_actor=p_actor,acceptance_note=case when p_action=''quote.accept_in_person'' then btrim(i->>''acceptance_note'') else null end where id=q.id;');
 execute ddl;
end $migration$;

-- An attendance record has no scheduled duration. Keep it out of the portal's
-- appointment list; shared guidance and its charges remain visible there.
do $portal_projection$
declare ddl text;needle text;
begin
 select pg_get_functiondef('public.care_read(uuid,uuid,text,uuid,uuid)'::regprocedure) into ddl;
 if position('and not a.walk_in' in ddl)>0 then return;end if;
 needle:='where a.tenant_id=p_tenant and a.person_id=p_person)';
 if position(needle in ddl)=0 then raise exception 'Care portal appointment projection changed';end if;
 ddl:=replace(ddl,needle,'where a.tenant_id=p_tenant and a.person_id=p_person and not a.walk_in)');
 execute ddl;
end $portal_projection$;
notify pgrst,'reload schema';
commit;
