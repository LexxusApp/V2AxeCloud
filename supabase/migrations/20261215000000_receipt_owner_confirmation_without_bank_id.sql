-- Human confirmation in the app follows the WhatsApp flow: no bank ID or OCR
-- data is required or invented. Preserve the receipt and actor as the audit trail.
begin;
set local lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.decidir_envio_comprovante(p_actor uuid,p_envio uuid,p_decisao text,p_fields jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp
AS $function$
declare e public.mensalidade_comprovante_envios; f public.financeiro; c public.filhos_de_santo;
 v_ref uuid; v_financeiro uuid; v_valor numeric; v_data date; v_reason text; v_count integer; v_comp date;
begin
 if p_decisao is null or p_decisao not in ('aceito','rejeitado') then raise exception 'Decisão inválida' using errcode='22023';end if;
 select financeiro_id into v_financeiro from public.mensalidade_comprovante_envios where id=p_envio;
 if not found then raise exception 'Comprovante não encontrado' using errcode='22023';end if;
 -- Same lock order as receipt_whatsapp_action: charge, then receipt.
 select * into f from public.financeiro where id=v_financeiro for update;
 if not found then raise exception 'Mensalidade não encontrada' using errcode='22023';end if;
 select * into e from public.mensalidade_comprovante_envios where id=p_envio for update;
 if e.id is null or e.financeiro_id is distinct from f.id then raise exception 'Vínculo financeiro alterado' using errcode='23505';end if;
 if not coalesce(public.comprovante_actor_gestor_financeiro(p_actor,e.tenant_id),false) then raise exception 'Somente o zelador deste terreiro pode decidir' using errcode='42501';end if;
 if exists(select 1 from public.filhos_de_santo where id=e.filho_id and user_id=p_actor) then raise exception 'Não é permitido confirmar a própria mensalidade' using errcode='42501';end if;
 if e.status=p_decisao then return jsonb_build_object('id',e.id,'status',e.status,'replayed',true,'financeiro_id',e.financeiro_id);end if;
 if e.status<>'em_analise' then raise exception 'Comprovante já decidido ou mensalidade quitada por outra via' using errcode='23505';end if;
 v_reason:=trim(coalesce(p_fields->>'motivo',''));
 if length(v_reason)>500 then raise exception 'Use até 500 caracteres na observação' using errcode='22023';end if;
 if p_decisao='rejeitado' then
  if length(v_reason)<3 then raise exception 'Informe o motivo da rejeição' using errcode='22023';end if;
  update public.mensalidade_comprovante_envios set status='rejeitado',decided_by=p_actor,decided_at=now(),decision_reason=v_reason,approved_fields=null where id=e.id;
 else
  if coalesce((p_fields->>'confirmo_recebimento')::boolean,false) is not true then raise exception 'Confirme o recebimento na conta do terreiro' using errcode='22023';end if;
  if coalesce(f.status,'') not in ('pendente','pending','atrasado','overdue') and not coalesce(f.status is null and f.descricao ilike '%(vencimento%',false) then raise exception 'Mensalidade já quitada ou alterada' using errcode='23505';end if;
  if f.categoria is distinct from 'Mensalidade' or coalesce(f.filho_id::text,lower(substring(f.descricao from '\(ID:([0-9a-fA-F-]{36})\)'))) is distinct from e.filho_id::text then raise exception 'Vínculo financeiro alterado' using errcode='23505';end if;
  select tenant_id into v_ref from public.perfil_lider where id=e.tenant_id;
  select * into c from public.filhos_de_santo where id=e.filho_id;
  if not(coalesce(f.tenant_id in(e.tenant_id,v_ref),false) or coalesce(f.lider_id in(e.tenant_id,v_ref),false)) or
     not(coalesce(c.tenant_id in(e.tenant_id,v_ref),false) or coalesce(c.lider_id in(e.tenant_id,v_ref),false)) then
   raise exception 'O vínculo com o terreiro foi alterado; revise o cadastro' using errcode='23505';end if;
  v_valor:=(p_fields->>'valor')::numeric;v_data:=(p_fields->>'data_pagamento')::date;
  if v_data is null or v_data>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'Informe a data efetiva do pagamento, sem data futura' using errcode='22023';end if;
  if v_valor is null or v_valor<=0 or v_valor*100<>trunc(v_valor*100) or v_valor is distinct from public.valor_mensalidade_na_data(f.valor,f.data_vencimento,f.mensalidade_multa,v_data) then raise exception 'O valor recebido deve corresponder ao total integral da mensalidade' using errcode='22023';end if;
  if exists(select 1 from public.financeiro_comprovantes where arquivo_sha256=e.arquivo_sha256) then raise exception 'Este comprovante já foi utilizado para confirmar um pagamento' using errcode='23505';end if;
  -- The existing active-file unique index also prevents reuse between receipts.
  -- Never manufacture a transaction identifier to satisfy the legacy ledger.
  update public.mensalidade_comprovante_envios set status='aceito',decided_by=p_actor,decided_at=now(),
   decision_reason=coalesce(nullif(v_reason,''),'Recebimento integral confirmado pelo zelador no app'),
   approved_fields=jsonb_build_object('canal','app','confirmo_recebimento',true,'valor',v_valor,'data_pagamento',v_data)
   where id=e.id;
  v_comp:=coalesce(f.data_vencimento,f.data);
  update public.financeiro set status='pago',tipo='entrada',valor=v_valor,data=v_data,data_pagamento=v_data,
   data_vencimento=v_comp,filho_id=e.filho_id,
   descricao='Mensalidade - '||coalesce(c.nome,'Filho')||' (competência '||v_comp::text||') (ID:'||e.filho_id::text||')'
   where id=f.id and (status in ('pendente','pending','atrasado','overdue') or (status is null and descricao ilike '%(vencimento%'));
  get diagnostics v_count=row_count;
  if v_count<>1 then raise exception 'A baixa não foi confirmada; atualize a mensalidade' using errcode='23505';end if;
 end if;
 insert into public.mensalidade_comprovante_eventos(envio_id,tenant_id,filho_id,submitted_by,tipo) values(e.id,e.tenant_id,e.filho_id,e.submitted_by,p_decisao);
 return jsonb_build_object('id',e.id,'status',p_decisao,'replayed',false,'financeiro_id',e.financeiro_id,'filho_id',e.filho_id,'tenant_id',e.tenant_id,'valor',v_valor,'competencia',coalesce(f.data_vencimento,f.data));
end $function$;
revoke all on function public.decidir_envio_comprovante(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.decidir_envio_comprovante(uuid,uuid,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
