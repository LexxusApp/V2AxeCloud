begin;
set local lock_timeout='3s';
set local statement_timeout='45s';
-- Private proof/payment records are accessed only by the authenticated API.
revoke all on public.mensalidade_comprovante_envios, public.mensalidade_comprovante_eventos,
 public.financeiro_comprovantes, public.payment_webhook_events, public.financeiro_revisoes,
 public.piloto_financeiro_acoes, public.financeiro_categorias_personalizadas from public, anon, authenticated;
revoke all on public.financeiro from public, anon;
revoke truncate, references, trigger on public.financeiro from authenticated;
-- Restore explicit RPC grants after the migration restored broad database defaults.
do $grants$
declare routine record;
begin
 for routine in select oid::regprocedure as signature,proname from pg_proc where pronamespace='public'::regnamespace
   and proname in ('registrar_lancamento_manual','registrar_envio_comprovante','decidir_envio_comprovante',
   'piloto_liquidar_mensalidade','piloto_criar_mensalidade_quitada','piloto_reabrir_mensalidade',
   'piloto_liquidar_cantina','piloto_cancelar_cantina','piloto_cancelar_mensalidade') loop
  execute format('revoke all on function %s from public,anon',routine.signature);
  if routine.proname in ('registrar_lancamento_manual','registrar_envio_comprovante','decidir_envio_comprovante') then
   execute format('revoke all on function %s from authenticated',routine.signature);
   execute format('grant execute on function %s to service_role',routine.signature);
  end if;
 end loop;
end $grants$;
CREATE OR REPLACE FUNCTION public.piloto_cancelar_mensalidade(p_tenant uuid, p_financeiro uuid, p_request uuid, p_antes jsonb, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare actor uuid;f public.financeiro;prior public.piloto_financeiro_acoes;
 reason text:=btrim(p_motivo);payload jsonb;result jsonb;snapshot jsonb;
begin
 actor:=public.piloto_validar_modulo(p_tenant,'finance','gerenciar');
 if p_request is null or p_financeiro is null or jsonb_typeof(p_antes) is distinct from 'object'
  or length(coalesce(reason,'')) not between 5 and 500 then
  raise exception 'Confira a mensalidade e informe o motivo da correção' using errcode='22023';
 end if;
 payload:=jsonb_build_object('operation','cancel_monthly','id',p_financeiro,'before',p_antes,'reason',reason);
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 perform pg_advisory_xact_lock(hashtextextended(p_tenant::text||':pilot-finance',0));
 select * into f from public.financeiro where id=p_financeiro
  and (tenant_id=p_tenant or tenant_id is null and lider_id=p_tenant) for update;
 if not found or f.categoria is distinct from 'Mensalidade' or f.tipo is distinct from 'entrada' then
  raise exception 'Mensalidade não encontrada nesta casa' using errcode='42501';
 end if;
 if actor<>p_tenant and exists(select 1 from public.filhos_de_santo where id=f.filho_id and user_id=actor) then
  raise exception 'A própria mensalidade deve ser corrigida pelo titular da casa' using errcode='42501';
 end if;
 select * into prior from public.piloto_financeiro_acoes where request_id=p_request;
 if found then
  if prior.actor<>actor or prior.tenant_id<>p_tenant or prior.financeiro_id<>f.id or prior.payload is distinct from payload then
   raise exception 'Identificador já utilizado em outra operação' using errcode='23505';
  end if;
  if f.status is distinct from 'cancelado' then raise exception 'A mensalidade mudou. Atualize a lista.' using errcode='23505';end if;
  return prior.result||jsonb_build_object('replayed',true);
 end if;
 snapshot:=jsonb_build_object('status',f.status,'valor',f.valor,'descricao',f.descricao,'filho_id',f.filho_id,
  'data',f.data,'data_vencimento',f.data_vencimento,'data_pagamento',f.data_pagamento,
  'mensalidade_multa',f.mensalidade_multa,'lancamento_manual',f.lancamento_manual);
 if snapshot is distinct from p_antes or coalesce(f.status,'') not in ('pendente','pending','atrasado','overdue','pago','paid','confirmado') then
  raise exception 'A mensalidade foi atualizada. Confira os dados antes de remover.' using errcode='23505';
 end if;
 if exists(select 1 from public.mensalidade_comprovante_envios where financeiro_id=f.id and status in ('em_analise','aceito'))
  or exists(select 1 from public.financeiro_comprovantes where financeiro_id=f.id and status='aceito') then
  raise exception 'Esta mensalidade tem comprovante em análise ou aceito. Confira a conciliação antes de corrigir.' using errcode='23505';
 end if;
 if f.status in ('pago','paid','confirmado') and not coalesce(f.lancamento_manual,false) then
  raise exception 'Este recebimento foi confirmado automaticamente. Confira a conciliação antes de corrigir.' using errcode='23505';
 end if;
 if f.cantina_comanda_id is not null or exists(select 1 from public.pedidos where financeiro_id=f.id) then
  raise exception 'Este lançamento está vinculado à Loja ou Cantina. Corrija pelo módulo de origem.' using errcode='23505';
 end if;
 update public.financeiro set status='cancelado',lancamento_manual=true where id=f.id;
 result:=jsonb_build_object('id',f.id,'status','cancelado','replayed',false,'original',to_jsonb(f));
 insert into public.piloto_financeiro_acoes(request_id,actor,tenant_id,financeiro_id,payload,result)
  values(p_request,actor,p_tenant,f.id,payload,result);
 insert into public.access_logs(event_type,user_id,tenant_id,target_type,target_id,description,metadata)
  values('finance.monthly_cancelled',actor,p_tenant,'financeiro',f.id::text,'Mensalidade removida por correção de lançamento',
   jsonb_build_object('reason',reason,'requestId',p_request,'before',to_jsonb(f)));
 return result;
end $function$;


commit;
