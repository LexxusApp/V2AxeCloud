-- Human confirmation over WhatsApp. These capabilities are service-role-only;
-- possession of a button never grants access without the owner's current phone.
begin;
create table public.mensalidade_comprovante_wa (
 id uuid primary key default gen_random_uuid(),
 envio_id uuid not null unique references public.mensalidade_comprovante_envios(id) on delete cascade,
 tenant_id uuid not null, recipient_phone text, actor_id uuid, expected_value numeric(12,2),
 status text not null default 'queued' check(status in ('queued','sending','accepted','failed','unknown','skipped')),
 attempts integer not null default 0, next_attempt_at timestamptz not null default now(),
 claimed_at timestamptz, message_id text, last_error text, sent_at timestamptz,
 created_at timestamptz not null default now()
);
create unique index receipt_wa_message_id on public.mensalidade_comprovante_wa(message_id) where message_id is not null;
create index receipt_wa_queue on public.mensalidade_comprovante_wa(status,next_attempt_at);
create table public.mensalidade_comprovante_wa_acoes (
 message_id text primary key, notification_id uuid not null references public.mensalidade_comprovante_wa(id) on delete cascade,
 action text not null check(action in ('view','approve')), actor_id uuid not null,
 result jsonb not null, created_at timestamptz not null default now()
);
alter table public.mensalidade_comprovante_wa enable row level security;
alter table public.mensalidade_comprovante_wa_acoes enable row level security;
revoke all on public.mensalidade_comprovante_wa,public.mensalidade_comprovante_wa_acoes from public,anon,authenticated;
grant all on public.mensalidade_comprovante_wa,public.mensalidade_comprovante_wa_acoes to service_role;

create function public.receipt_whatsapp_enqueue() returns trigger language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
begin
 insert into public.mensalidade_comprovante_wa(envio_id,tenant_id) values(new.id,new.tenant_id) on conflict(envio_id) do nothing;
 return new;
end $$;
create trigger receipt_whatsapp_enqueue after insert on public.mensalidade_comprovante_envios
for each row execute function public.receipt_whatsapp_enqueue();

create function public.receipt_whatsapp_owner(p_owner uuid) returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,public,pg_temp as $$
declare phone text;
begin
 select regexp_replace(coalesce(nullif(trim(p.whatsapp),''),nullif(trim(u.raw_user_meta_data->>'whatsapp'),''),''),'[^0-9]','','g')
 into phone from public.perfil_lider p join auth.users u on u.id=p.id
 where p.id=p_owner and p.deleted_at is null and not coalesce(p.is_blocked,false)
 and coalesce(p.role,'')<>'filho' and not exists(select 1 from public.filhos_de_santo c where c.user_id=p.id);
 if length(phone) in (10,11) then phone:='55'||phone;end if;
 if phone is null or phone !~ '^55[0-9]{10,11}$' then return null;end if;
 return jsonb_build_object('actor',p_owner,'phone',phone);
end $$;

create function public.receipt_whatsapp_claim(p_envio uuid default null) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,pg_temp as $$
declare item public.mensalidade_comprovante_wa;
begin
 -- An uncertain send must be investigated, never sent again automatically.
 update public.mensalidade_comprovante_wa set status='unknown',last_error='Envio interrompido; verificar entrega antes de repetir'
 where status='sending' and claimed_at<now()-interval '5 minutes';
 select * into item from public.mensalidade_comprovante_wa
 where status='queued' and next_attempt_at<=now() and (p_envio is null or envio_id=p_envio)
 order by created_at for update skip locked limit 1;
 if not found then return null;end if;
 update public.mensalidade_comprovante_wa set status='sending',attempts=attempts+1,claimed_at=now()
 where id=item.id returning * into item;
 return to_jsonb(item);
end $$;

create function public.receipt_whatsapp_action(p_ticket uuid,p_phone text,p_message text,p_action text,p_context text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare n public.mensalidade_comprovante_wa;e public.mensalidade_comprovante_envios;f public.financeiro;
 c public.filhos_de_santo;owner jsonb;prior public.mensalidade_comprovante_wa_acoes;
 result jsonb;ref uuid;comp date;paid date:=(now() at time zone 'America/Sao_Paulo')::date;amount numeric;child uuid;
begin
 if p_action is null or p_action not in ('view','approve') or length(coalesce(p_message,'')) not between 1 and 250 then
  raise exception 'Ação inválida' using errcode='22023';end if;
 select * into n from public.mensalidade_comprovante_wa where id=p_ticket;
 if not found then raise exception 'Aviso não encontrado' using errcode='42501';end if;
 owner:=public.receipt_whatsapp_owner(n.tenant_id);
 if owner is null or owner->>'phone' is distinct from p_phone or n.recipient_phone is distinct from p_phone
 or n.actor_id is distinct from n.tenant_id or n.status not in ('sending','accepted','unknown') then
  raise exception 'Somente o WhatsApp atual do zelador pode usar este aviso' using errcode='42501';end if;
 if n.message_id is not null and n.message_id is distinct from p_context then
  raise exception 'Mensagem original não confere' using errcode='42501';end if;
 -- Match the established finance -> receipt lock order used by in-app approval.
 select financeiro_id into ref from public.mensalidade_comprovante_envios where id=n.envio_id;
 select * into f from public.financeiro where id=ref for update;
 select * into e from public.mensalidade_comprovante_envios where id=n.envio_id for update;
 select * into n from public.mensalidade_comprovante_wa where id=p_ticket for update;
 select * into prior from public.mensalidade_comprovante_wa_acoes where message_id=p_message;
 if found then
  if prior.notification_id<>n.id or prior.action<>p_action then raise exception 'Mensagem já utilizada' using errcode='23505';end if;
  return prior.result||jsonb_build_object('replayed',true);
 end if;
 if e.id is null or f.id is null or e.tenant_id is distinct from n.tenant_id then raise exception 'Vínculo inválido' using errcode='42501';end if;
 if not public.comprovante_actor_gestor_financeiro(n.actor_id,e.tenant_id) then raise exception 'Acesso revogado' using errcode='42501';end if;
 if exists(select 1 from public.filhos_de_santo where id=e.filho_id and user_id=n.actor_id) then raise exception 'Não pode confirmar a própria mensalidade' using errcode='42501';end if;
 select tenant_id into ref from public.perfil_lider where id=e.tenant_id;
 select * into c from public.filhos_de_santo where id=e.filho_id;
 child:=coalesce(f.filho_id,substring(f.descricao from '(?i)\(ID:([0-9a-f-]{36})\)')::uuid);
 if child is distinct from e.filho_id or f.categoria is distinct from 'Mensalidade'
 or not(coalesce(f.tenant_id in(e.tenant_id,ref),false) or coalesce(f.lider_id in(e.tenant_id,ref),false))
 or not(coalesce(c.tenant_id in(e.tenant_id,ref),false) or coalesce(c.lider_id in(e.tenant_id,ref),false)) then
  raise exception 'O vínculo da mensalidade mudou' using errcode='42501';end if;
 comp:=coalesce(f.data_vencimento,f.data);
 result:=jsonb_build_object('id',e.id,'financeiro_id',f.id,'filho_id',e.filho_id,'tenant_id',e.tenant_id,'nome',c.nome,'competencia',comp,'replayed',false);
 if p_action='view' then
  result:=result||jsonb_build_object('status','file','storage_path',e.storage_path,'mime_type',e.mime_type);
 elsif e.status='aceito' or f.status in ('pago','paid') then
  result:=result||jsonb_build_object('status','already_paid');
 elsif e.status<>'em_analise' then
  result:=result||jsonb_build_object('status','decided');
 elsif n.created_at<now()-interval '30 days' then
  result:=result||jsonb_build_object('status','expired');
 else
  amount:=public.valor_mensalidade_na_data(f.valor,f.data_vencimento,f.mensalidade_multa,paid);
  if amount is null or amount<=0 or amount is distinct from n.expected_value then
   result:=result||jsonb_build_object('status','amount_changed');
  else
   if coalesce(f.status,'') not in ('pendente','pending','atrasado','overdue')
    and not coalesce(f.status is null and f.descricao ilike '%(vencimento%',false) then raise exception 'Mensalidade alterada' using errcode='23505';end if;
   if exists(select 1 from public.financeiro_comprovantes where arquivo_sha256=e.arquivo_sha256) then raise exception 'Comprovante já utilizado' using errcode='23505';end if;
   -- Do not invent bank identifiers or OCR data. This is an explicit owner confirmation.
   update public.mensalidade_comprovante_envios set status='aceito',decided_by=n.actor_id,decided_at=now(),
    decision_reason='Recebimento integral confirmado pelo zelador no WhatsApp',
    approved_fields=jsonb_build_object('canal','whatsapp','confirmo_recebimento',true,'valor',amount,'data_pagamento',paid,'whatsapp_message_id',p_message)
   where id=e.id;
   update public.financeiro set status='pago',tipo='entrada',valor=amount,data=paid,data_pagamento=paid,data_vencimento=comp,filho_id=e.filho_id,
    descricao='Mensalidade - '||coalesce(c.nome,'Filho')||' (competência '||comp::text||') (ID:'||e.filho_id::text||')' where id=f.id;
   insert into public.mensalidade_comprovante_eventos(envio_id,tenant_id,filho_id,submitted_by,tipo)
    values(e.id,e.tenant_id,e.filho_id,n.actor_id,'aceito') on conflict(envio_id,tipo) do nothing;
   result:=result||jsonb_build_object('status','paid','valor',amount,'data_pagamento',paid);
  end if;
 end if;
 insert into public.mensalidade_comprovante_wa_acoes(message_id,notification_id,action,actor_id,result)
 values(p_message,n.id,p_action,n.actor_id,result);
 return result;
end $$;
revoke all on function public.receipt_whatsapp_enqueue(),public.receipt_whatsapp_owner(uuid),public.receipt_whatsapp_claim(uuid),public.receipt_whatsapp_action(uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.receipt_whatsapp_owner(uuid),public.receipt_whatsapp_claim(uuid),public.receipt_whatsapp_action(uuid,text,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
