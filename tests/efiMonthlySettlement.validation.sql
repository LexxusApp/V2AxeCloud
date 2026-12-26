-- Only technical fixtures. No bank calls. The enclosing runner always rolls back.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
do $test$
declare house uuid:='6edfaeea-8304-45ec-ace2-55ca17c43e11'; child uuid:='770a3b5d-7e63-4829-ba5d-41bac6ec5826';
 debt uuid:=gen_random_uuid(); second uuid:=gen_random_uuid(); tx text:=replace(gen_random_uuid()::text,'-','');
 tx2 text:=replace(gen_random_uuid()::text,'-','');e2e text:='EQA'||replace(gen_random_uuid()::text,'-','');
 paid_at timestamptz:=now()-interval '1 minute';r jsonb;balance numeric; f public.financeiro; before jsonb;
begin
 select coalesce(sum(case when tipo='saida' then -valor else valor end),0) into balance from public.financeiro where tenant_id=house and status='pago';
 insert into public.financeiro(id,lider_id,tenant_id,filho_id,tipo,categoria,status,valor,data,data_vencimento,descricao)
 values(debt,house,house,child,'entrada','Mensalidade','pendente',50,'1908-01-10','1908-01-10','QA atomic bank rollback'),
 (second,house,house,child,'entrada','Mensalidade','cancelado',50,'1908-02-10','1908-02-10','QA cancelled bank rollback');
 insert into public.payment_webhook_events(provider,external_id,tenant_id,event_type,status,amount_cents,charge_id,payload)
 values('efi_pix_mensalidade','QA:'||tx,house,'charge_created','pending',5000,tx,jsonb_build_object('mensalidadeId',debt,'filhoId',child)),
 ('efi_pix_mensalidade','QA:'||tx2,house,'charge_created','pending',5000,tx2,jsonb_build_object('mensalidadeId',second,'filhoId',child));
 execute 'set local role service_role';
 begin perform public.confirmar_mensalidade_efi(house,tx,49,paid_at,e2e);raise exception 'Underpayment accepted';exception when unique_violation then null;end;
 begin perform public.confirmar_mensalidade_efi(gen_random_uuid(),tx,50,paid_at,e2e);raise exception 'Foreign house accepted';exception when insufficient_privilege then null;end;
 begin perform public.confirmar_mensalidade_efi(house,tx2,50,paid_at,e2e);raise exception 'Cancelled debt paid';exception when unique_violation then null;end;
 begin perform public.confirmar_mensalidade_efi(house,tx,50,now()+interval '1 day',e2e);raise exception 'Future payment accepted';exception when invalid_parameter_value then null;end;
 r:=public.confirmar_mensalidade_efi(house,tx,50,paid_at,e2e);
 if r->>'id'<>debt::text or r->>'replayed'<>'false' then raise exception 'Settlement not confirmed';end if;
 r:=public.confirmar_mensalidade_efi(house,tx,50,paid_at,e2e);
 if r->>'replayed'<>'true' then raise exception 'Replay not idempotent';end if;
 begin perform public.confirmar_mensalidade_efi(house,tx,50,paid_at,'DIFFERENT');raise exception 'Conflicting replay accepted';exception when unique_violation then null;end;
 execute 'reset role';
 -- Legacy confirmations lacking the new top-level E2E can be verified without a second credit.
 update public.payment_webhook_events set payload=payload-'endToEndId' where charge_id=tx and event_type='payment_confirmed';
 execute 'set local role service_role';
 r:=public.confirmar_mensalidade_efi(house,tx,50,paid_at,e2e);
 if r->>'replayed'<>'true' then raise exception 'Legacy bank replay not recognized';end if;
 execute 'reset role';
 if not exists(select 1 from public.financeiro where id=debt and status='pago' and data_pagamento=(paid_at at time zone 'America/Sao_Paulo')::date and data_vencimento='1908-01-10' and lancamento_manual=false) then raise exception 'Finance dates or source changed';end if;
 if (select count(*) from public.payment_webhook_events where charge_id=tx and event_type='payment_confirmed')<>1 then raise exception 'Confirmation duplicated';end if;
 if (select coalesce(sum(case when tipo='saida' then -valor else valor end),0) from public.financeiro where tenant_id=house and status='pago')<>balance+50 then raise exception 'Cash not changed exactly once';end if;
 -- The owner may remove an automatic receipt. A replay must preserve this correction.
 select * into f from public.financeiro where id=debt;
 before:=jsonb_build_object('status',f.status,'valor',f.valor,'descricao',f.descricao,'filho_id',f.filho_id,'data',f.data,'data_vencimento',f.data_vencimento,'data_pagamento',f.data_pagamento,'mensalidade_multa',f.mensalidade_multa,'lancamento_manual',f.lancamento_manual);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',house,'role','authenticated')::text,true);
 r:=public.piloto_cancelar_mensalidade(house,debt,gen_random_uuid(),before,'Correção autorizada de baixa automática');
 if r->>'status'<>'cancelado' then raise exception 'Owner automatic correction rejected';end if;
 execute 'set local role service_role';
 r:=public.confirmar_mensalidade_efi(house,tx,50,paid_at,e2e);
 if r->>'replayed'<>'true' or r->>'cancelled'<>'true' then raise exception 'Bank replay lost owner correction';end if;
 execute 'reset role';
 if (select status from public.financeiro where id=debt)<>'cancelado' then raise exception 'Bank replay resurrected the removed receipt';end if;
 if (select count(*) from public.payment_webhook_events where charge_id=tx and event_type='payment_confirmed')<>1 then raise exception 'Owner correction removed the bank audit';end if;
 if (select coalesce(sum(case when tipo='saida' then -valor else valor end),0) from public.financeiro where tenant_id=house and status='pago')<>balance then raise exception 'Removed automatic receipt still counted in cash';end if;
 if has_function_privilege('anon','public.confirmar_mensalidade_efi(uuid,text,numeric,timestamptz,text)','EXECUTE') or has_function_privilege('authenticated','public.confirmar_mensalidade_efi(uuid,text,numeric,timestamptz,text)','EXECUTE') then raise exception 'Settlement exposed to browser';end if;
end $test$;
rollback;
select 'passed' as atomic_efi_settlement, 'all financial and payment-event fixtures rolled back' as persistence;
