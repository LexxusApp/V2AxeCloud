-- Avoid conflict with piloto_comunicados_envios.notice_id during edits.
begin;
create or replace function public.piloto_comunicados_salvar(p_tenant uuid,p_notice jsonb,p_expected bigint default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare canonical jsonb;record public.piloto_comunicados;v_notice_id uuid;
begin
 canonical:=public.piloto_comunicados_validar(p_tenant,p_notice);
 begin v_notice_id:=(p_notice->>'id')::uuid;exception when invalid_text_representation then
  raise exception 'Identificação inválida' using errcode='22023';end;
 if v_notice_id is null then raise exception 'Identificação obrigatória' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(v_notice_id::text,0));
 select * into record from public.piloto_comunicados where id=v_notice_id for update;
 if found then
  if record.tenant_id<>p_tenant or record.deleted_at is not null then raise exception 'Registro removido ou indisponível' using errcode='23505';end if;
  if record.dados=canonical then return public.piloto_comunicados_json(record,true);end if;
  if record.revision is distinct from p_expected then raise exception 'O comunicado mudou. Atualize antes de salvar' using errcode='23505';end if;
  if exists(select 1 from public.piloto_comunicados_envios where notice_id=record.id and revision=record.revision and state in ('pending','sending') and updated_at>now()-interval '2 minutes') then
   raise exception 'Aguarde a conclusão do envio antes de editar' using errcode='23505';end if;
  update public.piloto_comunicados_envios set state='skipped',error='Versão substituída antes do envio',updated_at=clock_timestamp() where notice_id=record.id and revision=record.revision and state='pending';
  update public.piloto_comunicados set dados=canonical,revision=revision+1,updated_at=clock_timestamp(),
   published_at=case when canonical->>'status'='published' then coalesce(published_at,clock_timestamp()) else null end
   where id=v_notice_id returning * into record;
 else
  if p_expected is not null then raise exception 'Registro não encontrado. Atualize o mural' using errcode='23505';end if;
  insert into public.piloto_comunicados(id,tenant_id,dados,published_at) values(v_notice_id,p_tenant,canonical,
   case when canonical->>'status'='published' then clock_timestamp() else null end) returning * into record;
 end if;
 return public.piloto_comunicados_json(record,true);
end $$;
notify pgrst, 'reload schema';
commit;
