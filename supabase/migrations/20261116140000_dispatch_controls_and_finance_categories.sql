begin;
set local lock_timeout='3s';
set local statement_timeout='45s';
create function public.piloto_disparos_estado(p_meta jsonb) returns jsonb language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare defaults jsonb:='{"enviosAtivos":true,"notifAcesso":true,"notifGiras":true,"notifFinanceiro":true,"notifCantina":false,"notifObrigacoes":false,"notifComunicados":true,"notifReza":true,"notifAniversarios":true,"notifLoja":true,"notifBiblioteca":true,"notifGaleria":true,"notifComprovantes":true,"notifAssinatura":true,"monthlyCadenceConfigured":false,"monthlyBeforePerWeek":0,"monthlyAfterPerWeek":0}';result jsonb;item record;v_value jsonb;
begin
 result:=defaults;
 for item in select key,value from jsonb_each(defaults) loop
  v_value:=p_meta->'preferences'->item.key;
  if jsonb_typeof(item.value)='boolean' and jsonb_typeof(v_value)='boolean' then result:=jsonb_set(result,array[item.key],v_value);
  elsif jsonb_typeof(item.value)='number' and jsonb_typeof(v_value)='number' and v_value::text ~ '^[0-3]$' then result:=jsonb_set(result,array[item.key],v_value);end if;
 end loop;
 return result;
end $$;
create function public.piloto_ler_disparos(p_tenant uuid) returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare metadata jsonb;
begin
 perform public.piloto_validar_zelador(p_tenant);
 select c.metadata into metadata from public.whatsapp_config c where c.tenant_id=p_tenant;
 return public.piloto_disparos_estado(coalesce(metadata,'{}'));
end $$;
create function public.piloto_configurar_disparos(p_tenant uuid,p_patch jsonb,p_antes jsonb) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare meta jsonb;state jsonb;item record;actor uuid;unchanged boolean:=true;
begin
 actor:=public.piloto_validar_zelador(p_tenant);
 if jsonb_typeof(p_patch) is distinct from 'object' or jsonb_typeof(p_antes) is distinct from 'object' or p_patch='{}'::jsonb then raise exception 'Confira a configuração dos disparos' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_tenant::text||':pilot-whatsapp-config',0));
 select c.metadata into meta from public.whatsapp_config c where c.tenant_id=p_tenant for update;meta:=coalesce(meta,'{}');state:=public.piloto_disparos_estado(meta);
 for item in select key,value from jsonb_each(p_patch) loop
  if not(state ? item.key) or jsonb_typeof(item.value)<>jsonb_typeof(state->item.key) or (jsonb_typeof(item.value)='number' and item.value::text !~ '^[0-3]$') then raise exception 'Preferência de disparo inválida' using errcode='22023';end if;
  if item.value is distinct from state->item.key then unchanged:=false;end if;
 end loop;
 if unchanged then return state;end if;
 for item in select key,value from jsonb_each(p_patch) loop
  if state->item.key is distinct from p_antes->item.key then raise exception 'Esta preferência mudou em outro aparelho. Atualize antes de salvar.' using errcode='23505';end if;
 end loop;
 meta:=meta||jsonb_build_object('channel','official','preferences',coalesce(meta->'preferences','{}')||p_patch);
 insert into public.whatsapp_config(id,tenant_id,status,metadata) values(p_tenant,p_tenant,'CONNECTED',meta)
 on conflict(tenant_id) do update set metadata=excluded.metadata,updated_at=now();
 insert into public.access_logs(event_type,user_id,tenant_id,target_type,target_id,description,metadata)
 values('whatsapp.preferences_changed',actor,p_tenant,'whatsapp',p_tenant::text,'Preferências dos disparos atualizadas pela zeladoria',jsonb_build_object('changes',p_patch));
 return public.piloto_disparos_estado(meta);
end $$;

create table public.financeiro_categorias_personalizadas(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.perfil_lider(id) on delete cascade,
 nome text not null check(length(btrim(nome)) between 2 and 60),created_by uuid not null,created_at timestamptz not null default now());
create unique index financeiro_categorias_personalizadas_nome on public.financeiro_categorias_personalizadas(tenant_id,lower(btrim(nome)));
alter table public.financeiro_categorias_personalizadas enable row level security;
revoke all on public.financeiro_categorias_personalizadas from public,anon,authenticated;
grant all on public.financeiro_categorias_personalizadas to service_role;
create function public.piloto_categorias_financeiras(p_tenant uuid,p_nome text default null) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare actor uuid;result jsonb;name text:=btrim(p_nome);
begin
 actor:=public.piloto_validar_modulo(p_tenant,'finance',case when p_nome is null then 'visualizar' else 'gerenciar' end);
 if p_nome is not null then
  if length(name) not between 2 and 60 or name ~ '[[:cntrl:]]' then raise exception 'Informe uma categoria de 2 a 60 caracteres' using errcode='22023';end if;
  if lower(name) not in ('mensalidade','doação','insumos','contas','manutenção','evento','cantina','loja','outros') then
   insert into public.financeiro_categorias_personalizadas(tenant_id,nome,created_by) values(p_tenant,name,actor) on conflict do nothing;
  end if;
 end if;
 select coalesce(jsonb_agg(c.nome order by lower(c.nome)),'[]') into result from public.financeiro_categorias_personalizadas c where c.tenant_id=p_tenant;
 return result;
end $$;

create function public.piloto_cancelar_cantina(p_tenant uuid,p_transacao uuid,p_request uuid,p_status text,p_centavos bigint,p_motivo text) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare actor uuid;f public.financeiro;prior public.comercio_eventos;reason text:=btrim(p_motivo);
begin
 actor:=public.piloto_validar_modulo(p_tenant,'cantina','gerenciar');
 if p_request is null or p_transacao is null or p_status not in ('pago','pendente') or p_centavos is null or p_centavos<=0 or length(coalesce(reason,'')) not between 5 and 500 then raise exception 'Confira a comanda e informe o motivo da correção' using errcode='22023';end if;
 select * into f from public.financeiro where id=p_transacao and (tenant_id=p_tenant or tenant_id is null and lider_id=p_tenant) for update;
 if not found or f.categoria is distinct from 'Cantina' or f.tipo is distinct from 'entrada' then raise exception 'Comanda não encontrada nesta casa' using errcode='42501';end if;
 select * into prior from public.comercio_eventos where tenant_id=p_tenant and financeiro_id=f.id and acao='cancelar' and detalhes->>'requestId'=p_request::text limit 1;
 if found then
  if prior.detalhes->>'reason' is distinct from reason then raise exception 'Identificação da correção já utilizada' using errcode='23505';end if;
  return jsonb_build_object('id',f.id,'status',f.status,'replayed',true);
 end if;
 if f.status is distinct from p_status or round(f.valor*100)::bigint<>p_centavos then raise exception 'A comanda foi atualizada. Confira o histórico antes de remover.' using errcode='23505';end if;
 if exists(select 1 from public.pedidos where financeiro_id=f.id) then raise exception 'Remova este pedido pela Loja para conferir o estoque' using errcode='23505';end if;
 update public.financeiro set status='cancelado' where id=f.id;
 insert into public.comercio_eventos(tenant_id,actor_id,financeiro_id,acao,detalhes) values(p_tenant,actor,f.id,'cancelar',jsonb_build_object('requestId',p_request,'reason',reason,'before',to_jsonb(f),'source','cantina_correction'));
 return jsonb_build_object('id',f.id,'status','cancelado','replayed',false);
end $$;
revoke all on function public.piloto_disparos_estado(jsonb),public.piloto_ler_disparos(uuid),public.piloto_configurar_disparos(uuid,jsonb,jsonb),public.piloto_categorias_financeiras(uuid,text),public.piloto_cancelar_cantina(uuid,uuid,uuid,text,bigint,text) from public,anon;
grant execute on function public.piloto_ler_disparos(uuid),public.piloto_configurar_disparos(uuid,jsonb,jsonb),public.piloto_categorias_financeiras(uuid,text),public.piloto_cancelar_cantina(uuid,uuid,uuid,text,bigint,text) to authenticated,service_role;
notify pgrst,'reload schema';
commit;
