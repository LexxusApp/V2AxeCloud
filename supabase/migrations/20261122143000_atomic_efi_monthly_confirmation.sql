begin;
set local lock_timeout='3s';
create or replace function public.confirmar_mensalidade_efi(p_tenant uuid,p_txid text,p_valor numeric,p_pago_em timestamptz,p_e2e text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare e public.payment_webhook_events; f public.financeiro; prior public.payment_webhook_events; due date; paid date;
begin
 if p_tenant is null or length(coalesce(p_txid,'')) not between 1 and 160
   or p_valor is null or p_valor<=0 or p_valor*100<>trunc(p_valor*100)
   or p_valor>21474836.47 or p_pago_em is null or p_pago_em>now()+interval '5 minutes'
   or length(coalesce(p_e2e,'')) not between 1 and 80 then
   raise exception 'Confirmação bancária inválida' using errcode='22023';
 end if;
 paid:=(p_pago_em at time zone 'America/Sao_Paulo')::date;
 select * into e from public.payment_webhook_events where provider='efi_pix_mensalidade'
  and tenant_id=p_tenant and charge_id=p_txid and event_type='charge_created' order by occurred_at desc limit 1 for update;
 if not found then raise exception 'Cobrança bancária não encontrada' using errcode='42501';end if;
 select * into f from public.financeiro where id=(e.payload->>'mensalidadeId')::uuid and tenant_id=p_tenant for update;
 if not found or f.categoria is distinct from 'Mensalidade' or f.tipo is distinct from 'entrada'
   or f.filho_id is distinct from (e.payload->>'filhoId')::uuid then
   raise exception 'Vínculo da cobrança bancária inválido' using errcode='42501';
 end if;
 if e.amount_cents is distinct from (p_valor*100)::integer then
   raise exception 'Valor recebido diverge da cobrança bancária' using errcode='23505';
 end if;
 select * into prior from public.payment_webhook_events where provider='efi_pix_mensalidade'
   and external_id=p_txid||':status:paid';
 if found then
   if prior.tenant_id is distinct from p_tenant or prior.amount_cents is distinct from e.amount_cents
     or prior.payload->>'mensalidadeId' is distinct from f.id::text
     or (coalesce(prior.payload->>'endToEndId',prior.payload->'pixItem'->>'endToEndId') is not null
       and coalesce(prior.payload->>'endToEndId',prior.payload->'pixItem'->>'endToEndId') is distinct from p_e2e)
     or coalesce(f.status,'') not in ('pago','cancelado') or f.valor is distinct from p_valor then
     raise exception 'Confirmação já registrada com dados diferentes' using errcode='23505';
   end if;
   if prior.payload->>'endToEndId' is null then
    update public.payment_webhook_events set payload=payload||jsonb_build_object('endToEndId',p_e2e,'pago_em',p_pago_em) where id=prior.id;
   end if;
   return jsonb_build_object('id',f.id,'replayed',true,'cancelled',f.status='cancelado','filhoId',f.filho_id,'valor',f.valor,'competencia',coalesce(f.data_vencimento,f.data));
 end if;
 if coalesce(f.status,'') not in ('pendente','pending','atrasado','overdue')
   or public.valor_mensalidade_na_data(f.valor,f.data_vencimento,f.mensalidade_multa,paid) is distinct from p_valor then
   raise exception 'Mensalidade alterada; confira a conciliação bancária' using errcode='23505';
 end if;
 if exists(select 1 from public.payment_webhook_events where provider='efi_pix_mensalidade'
   and event_type='payment_confirmed' and payload->>'endToEndId'=p_e2e) then
   raise exception 'Pagamento bancário já vinculado a outra cobrança' using errcode='23505';
 end if;
 due:=coalesce(f.data_vencimento,f.data);
 update public.financeiro set status='pago',data=paid,data_pagamento=paid,data_vencimento=due,
   lancamento_manual=false,descricao=coalesce(descricao,'Mensalidade')||' [Baixa Automática Efí]' where id=f.id;
 insert into public.payment_webhook_events(provider,external_id,tenant_id,event_type,status,payment_method,amount_cents,charge_id,message,payload,occurred_at)
 values('efi_pix_mensalidade',p_txid||':status:paid',p_tenant,'payment_confirmed','paid','pix',e.amount_cents,p_txid,
   'Mensalidade confirmada pela API bancária',e.payload||jsonb_build_object('valor',p_valor,'txid',p_txid,'endToEndId',p_e2e,'pago_em',p_pago_em),p_pago_em);
 return jsonb_build_object('id',f.id,'replayed',false,'filhoId',f.filho_id,'valor',p_valor,'competencia',due);
end $$;
revoke all on function public.confirmar_mensalidade_efi(uuid,text,numeric,timestamptz,text) from public,anon,authenticated;
grant execute on function public.confirmar_mensalidade_efi(uuid,text,numeric,timestamptz,text) to service_role;
-- Even different charges must not apply the same bank transfer concurrently.
create unique index if not exists efi_monthly_unique_end_to_end on public.payment_webhook_events ((payload->>'endToEndId'))
 where provider='efi_pix_mensalidade' and event_type='payment_confirmed' and payload->>'endToEndId' is not null;
commit;
