-- Receipt IDs and individual library recipients are historical references after a member leaves.
-- Keep the original identity, proof files and anti-reuse fingerprints; validate live references on insertion.
begin;
set local lock_timeout = '5s';

alter table public.mensalidade_comprovante_envios add column if not exists filho_nome text;
alter table public.financeiro_comprovantes add column if not exists filho_nome text;
alter table public.piloto_biblioteca_privada add column if not exists destinatario_nome text;
update public.mensalidade_comprovante_envios e set filho_nome=f.nome from public.filhos_de_santo f where f.id=e.filho_id and e.filho_nome is null;
update public.financeiro_comprovantes e set filho_nome=f.nome from public.filhos_de_santo f where f.id=e.filho_id and e.filho_nome is null;
update public.piloto_biblioteca_privada e set destinatario_nome=f.nome from public.filhos_de_santo f where f.id=e.destinatario and e.destinatario_nome is null;

create or replace function public.member_history_live_reference()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_id uuid; v_child public.filhos_de_santo; v_tenant_ref uuid;
begin
 v_id := (to_jsonb(new)->>tg_argv[0])::uuid;
 if tg_op='UPDATE' and (to_jsonb(old)->>tg_argv[0]) is not distinct from (to_jsonb(new)->>tg_argv[0]) then return new; end if;
 if v_id is null then return new; end if;
 select * into v_child from public.filhos_de_santo where id=v_id for key share;
 if not found then raise exception 'Membro não encontrado para este vínculo' using errcode='23503'; end if;
 select tenant_id into v_tenant_ref from public.perfil_lider where id=new.tenant_id;
 if not (coalesce(v_child.lider_id in(new.tenant_id,v_tenant_ref),false) or coalesce(v_child.tenant_id in(new.tenant_id,v_tenant_ref),false)) then
   raise exception 'Membro não pertence a este terreiro' using errcode='42501';
 end if;
 new := jsonb_populate_record(new,jsonb_build_object(tg_argv[1],v_child.nome));
 return new;
end $$;
revoke all on function public.member_history_live_reference() from public,anon,authenticated;

drop trigger if exists member_history_reference on public.mensalidade_comprovante_envios;
create trigger member_history_reference before insert or update of filho_id on public.mensalidade_comprovante_envios
for each row execute function public.member_history_live_reference('filho_id','filho_nome');
drop trigger if exists member_history_reference on public.financeiro_comprovantes;
create trigger member_history_reference before insert or update of filho_id on public.financeiro_comprovantes
for each row execute function public.member_history_live_reference('filho_id','filho_nome');
drop trigger if exists member_history_reference on public.piloto_biblioteca_privada;
create trigger member_history_reference before insert or update of destinatario on public.piloto_biblioteca_privada
for each row execute function public.member_history_live_reference('destinatario','destinatario_nome');

alter table public.mensalidade_comprovante_envios drop constraint if exists mensalidade_comprovante_envios_filho_id_fkey;
alter table public.financeiro_comprovantes drop constraint if exists financeiro_comprovantes_filho_id_fkey;
alter table public.piloto_biblioteca_privada drop constraint if exists piloto_biblioteca_privada_destinatario_fkey;

create or replace function public.archive_deleted_member_history()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 -- Closing a pending review never settles, reverses or removes the financial entry.
 with closed as (
   update public.mensalidade_comprovante_envios set status='encerrado',decided_at=now(),
     decision_reason='Análise encerrada porque o cadastro do membro foi excluído.'
   where filho_id=old.id and status='em_analise' returning *
 ) insert into public.mensalidade_comprovante_eventos(envio_id,tenant_id,filho_id,submitted_by,tipo)
   select id,tenant_id,filho_id,submitted_by,'encerrado' from closed;
 -- Retain individual PDF revisions privately; never turn them into house-wide material.
 update public.piloto_biblioteca_privada set retired_at=now()
 where destinatario=old.id and retired_at is null;
 return old;
end $$;
revoke all on function public.archive_deleted_member_history() from public,anon,authenticated;
drop trigger if exists member_archive_history on public.filhos_de_santo;
create trigger member_archive_history before delete on public.filhos_de_santo
for each row execute function public.archive_deleted_member_history();

create or replace function public.delete_member_preserving_history(p_child uuid,p_tenant uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare c public.filhos_de_santo;
begin
 select * into c from public.filhos_de_santo where id=p_child and (tenant_id=p_tenant or lider_id=p_tenant);
 if not found then return null; end if;
 -- Use the same financial -> review lock order as receipt approval.
 perform f.id from public.financeiro f where f.filho_id::text=p_child::text or f.id in (
   select e.financeiro_id from public.mensalidade_comprovante_envios e where e.filho_id=p_child
 ) order by f.id for update;
 perform e.id from public.mensalidade_comprovante_envios e where e.filho_id=p_child order by e.id for update;
 select * into c from public.filhos_de_santo where id=p_child and (tenant_id=p_tenant or lider_id=p_tenant) for update;
 if not found then return null; end if;
 delete from public.filhos_de_santo where id=c.id;
 return jsonb_build_object('success',true,'id',c.id);
end $$;
revoke all on function public.delete_member_preserving_history(uuid,uuid) from public,anon,authenticated;
grant execute on function public.delete_member_preserving_history(uuid,uuid) to service_role;

create or replace view public.mensalidade_comprovante_lista as
select e.id,e.tenant_id,e.filho_id,e.financeiro_id,e.submitted_by,e.status,e.created_at,e.decided_at,
 e.decision_reason,e.analysis_status,e.analysis,e.alerts,e.submitted_value,e.approved_fields,
 false as legacy,e.mime_type,e.filho_nome from public.mensalidade_comprovante_envios e
union all
select r.id,r.tenant_id,r.filho_id,r.financeiro_id,null::uuid as submitted_by,'aceito'::text as status,
 r.created_at,r.accepted_at as decided_at,null::text as decision_reason,'concluida'::text as analysis_status,
 jsonb_build_object('valor',r.valor,'data',r.data_pagamento,'beneficiario',r.beneficiario_lido,'id_transacao',r.id_transacao_norm) as analysis,
 '[]'::jsonb as alerts,r.valor as submitted_value,null::jsonb as approved_fields,true as legacy,null::text as mime_type,r.filho_nome
from public.financeiro_comprovantes r where r.status='aceito' and not exists (
 select 1 from public.mensalidade_comprovante_envios e where e.arquivo_sha256=r.arquivo_sha256 and e.status='aceito'
);
notify pgrst,'reload schema';
commit;
