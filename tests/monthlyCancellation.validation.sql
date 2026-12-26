begin;
set local statement_timeout='30s';
create function pg_temp.monthly_snapshot(f public.financeiro) returns jsonb language sql as $$
select jsonb_build_object('status',f.status,'valor',f.valor,'descricao',f.descricao,'filho_id',f.filho_id,
 'data',f.data,'data_vencimento',f.data_vencimento,'data_pagamento',f.data_pagamento,
 'mensalidade_multa',f.mensalidade_multa,'lancamento_manual',f.lancamento_manual);
$$;
do $$
declare owner_id uuid;other_id uuid;child uuid:=gen_random_uuid();pending uuid:=gen_random_uuid();paid uuid:=gen_random_uuid();auto_paid uuid:=gen_random_uuid();
 req uuid:=gen_random_uuid();f public.financeiro;snapshot jsonb;result jsonb;blocked boolean;
begin
 select id into strict owner_id from public.perfil_lider where email like 'axecloud-audit-manager-%@example.invalid' limit 1;
 select id into strict other_id from public.perfil_lider where email like 'axecloud-audit-other-%@example.invalid' limit 1;
 insert into public.filhos_de_santo(id,lider_id,tenant_id,nome,status) values(child,owner_id,owner_id,'QA cancellation rollback','Ativo');
 insert into public.financeiro(id,lider_id,tenant_id,filho_id,categoria,tipo,status,valor,data,data_vencimento,data_pagamento,lancamento_manual,descricao)
 values(pending,owner_id,owner_id,child,'Mensalidade','entrada','pendente',81,'2026-10-10','2026-10-10',null,true,'QA pending'),
 (paid,owner_id,owner_id,child,'Mensalidade','entrada','pago',82,'2026-11-17','2026-10-10','2026-11-17',true,'QA paid'),
 (auto_paid,owner_id,owner_id,child,'Mensalidade','entrada','pago',83,'2026-11-17','2026-10-10','2026-11-17',false,'QA bank confirmation');
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 select * into f from public.financeiro where id=pending;snapshot:=pg_temp.monthly_snapshot(f);
 blocked:=false;begin perform public.piloto_cancelar_mensalidade(owner_id,pending,req,snapshot||'{"valor":80}','Teste valor antigo');exception when unique_violation then blocked:=true;end;
 if not blocked then raise exception 'stale value accepted';end if;
 perform set_config('request.jwt.claim.sub',other_id::text,true);
 blocked:=false;begin perform public.piloto_cancelar_mensalidade(owner_id,pending,req,snapshot,'Teste outra casa');exception when insufficient_privilege then blocked:=true;end;
 if not blocked then raise exception 'cross tenant actor accepted';end if;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 insert into public.financeiro_comprovantes(tenant_id,financeiro_id,filho_id,arquivo_sha256,id_transacao_norm,valor,data_pagamento,beneficiario_lido,status)
 values(owner_id,pending,child,repeat('a',64),'QACANCELLATIONPROOF',81,'2026-11-17','QA beneficiary','aceito');
 blocked:=false;begin perform public.piloto_cancelar_mensalidade(owner_id,pending,req,snapshot,'Teste comprovante aceito');exception when unique_violation then blocked:=true;end;
 if not blocked then raise exception 'accepted receipt silently cancelled';end if;
 delete from public.financeiro_comprovantes where financeiro_id=pending;
 result:=public.piloto_cancelar_mensalidade(owner_id,pending,req,snapshot,'Valor lançado errado');
 if result->>'status'<>'cancelado' then raise exception 'pending not cancelled';end if;
 result:=public.piloto_cancelar_mensalidade(owner_id,pending,req,snapshot,'Valor lançado errado');
 if result->>'replayed'<>'true' then raise exception 'replay not idempotent';end if;
 blocked:=false;begin perform public.piloto_cancelar_mensalidade(owner_id,pending,req,snapshot,'Outro motivo');exception when unique_violation then blocked:=true;end;
 if not blocked then raise exception 'reused request accepted';end if;
 select * into f from public.financeiro where id=paid;
 result:=public.piloto_cancelar_mensalidade(owner_id,paid,gen_random_uuid(),pg_temp.monthly_snapshot(f),'Recebimento lançado errado');
 if result->'original'->>'status'<>'pago' or result->'original'->>'data_pagamento'<>'2026-11-17' then raise exception 'paid original not preserved';end if;
 select * into f from public.financeiro where id=auto_paid;
 result:=public.piloto_cancelar_mensalidade(owner_id,auto_paid,gen_random_uuid(),pg_temp.monthly_snapshot(f),'Correção autorizada de baixa automática');
 if result->>'status'<>'cancelado' or result->'original'->>'status'<>'pago' then raise exception 'automatic correction or original audit missing';end if;
 if (select count(*) from public.piloto_financeiro_acoes where financeiro_id in(pending,paid,auto_paid))<>3 then raise exception 'audit count wrong';end if;
 if (select sum(valor) from public.financeiro where id in(pending,paid) and status='pago') is not null then raise exception 'cancelled income still in cash';end if;
 if has_function_privilege('anon','public.piloto_cancelar_mensalidade(uuid,uuid,uuid,jsonb,text)','execute') then raise exception 'anonymous execution allowed';end if;
 raise notice 'PASS: pending and manual paid cancellation, unchanged original, stale update, tenant isolation, idempotency, automatic correction allowed with original audit';
end $$;
rollback;
