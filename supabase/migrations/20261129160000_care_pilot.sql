begin;
set local lock_timeout='3s';
set local statement_timeout='60s';

-- Private CRM and care workflows. The database keeps personal and financial
-- records behind server-only RPCs; the public portal only receives explicit
-- projections from care_read.
create table public.care_settings(
 tenant_id uuid primary key check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid),
 enabled boolean not null default true,
 timezone text not null default 'America/Sao_Paulo' check(timezone='America/Sao_Paulo'),
 weekly_hours jsonb not null default '[]'::jsonb check(jsonb_typeof(weekly_hours)='array'),
 version integer not null default 1,
 updated_at timestamptz not null default now()
);
create table public.care_people(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid),
 name text not null check(length(btrim(name)) between 2 and 160), birth_date date, city text, phone text, email text, source text,
 active boolean not null default true, legacy_id uuid, version integer not null default 1,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(tenant_id,id),unique(tenant_id,legacy_id)
);
create index care_people_search_idx on public.care_people(tenant_id,lower(name));
create table public.care_identities(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid),
 phone text not null check(phone ~ '^\+[1-9][0-9]{7,14}$'), person_id uuid not null,verified_at timestamptz not null default now(),
 active boolean not null default true,created_at timestamptz not null default now(),
 unique(tenant_id,id),unique(tenant_id,phone),
 foreign key(tenant_id,person_id) references public.care_people(tenant_id,id)
);
create table public.care_services(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid),
 name text not null check(length(btrim(name)) between 2 and 160),description text not null default '' check(length(description)<=3000),
 duration_minutes integer not null check(duration_minutes between 10 and 480),price_cents bigint check(price_cents is null or price_cents between 0 and 99999999999),
 public_booking boolean not null default false,active boolean not null default true,version integer not null default 1,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(tenant_id,id)
);
create table public.care_service_materials(
 tenant_id uuid not null,item_id uuid not null,service_id uuid not null,quantity_milli bigint not null check(quantity_milli>0),
 primary key(tenant_id,service_id,item_id),foreign key(tenant_id,service_id) references public.care_services(tenant_id,id) on delete cascade
);
create table public.care_appointments(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid),
 person_id uuid not null,service_id uuid,quote_id uuid,return_of uuid,starts_at timestamptz not null,ends_at timestamptz not null,
 status text not null default 'confirmed' check(status in ('confirmed','in_progress','completed','no_show','cancelled')),
 version integer not null default 1,legacy_id uuid,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 check(ends_at>starts_at and ends_at-starts_at<=interval '8 hours'),unique(tenant_id,id),unique(tenant_id,legacy_id),
 foreign key(tenant_id,person_id) references public.care_people(tenant_id,id),
 foreign key(tenant_id,service_id) references public.care_services(tenant_id,id),
 foreign key(tenant_id,return_of) references public.care_appointments(tenant_id,id)
);
create index care_appointments_schedule_idx on public.care_appointments(tenant_id,starts_at,ends_at) where status not in ('cancelled','completed','no_show');
create table public.care_blocks(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid),
 starts_at timestamptz not null,ends_at timestamptz not null,reason text not null default '' check(length(reason)<=500),
 check(ends_at>starts_at and ends_at-starts_at<=interval '24 hours'),unique(tenant_id,id)
);
create table public.care_notes(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid),person_id uuid not null,
 appointment_id uuid,entity text not null default '' check(length(entity)<=160),private_notes text not null default '' check(length(private_notes)<=12000),
 guidance text not null default '' check(length(guidance)<=5000),suggested_work text not null default '' check(length(suggested_work)<=5000),
 shared boolean not null default false,author_id uuid not null,version integer not null default 1,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(tenant_id,id),foreign key(tenant_id,person_id) references public.care_people(tenant_id,id),
 foreign key(tenant_id,appointment_id) references public.care_appointments(tenant_id,id)
);
create table public.care_quotes(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid),person_id uuid not null,
 appointment_id uuid,version integer not null default 1,status text not null default 'draft'
 check(status in ('draft','sent','approved','executing','completed','rejected','cancelled','superseded','expired')),
 guidance text not null default '' check(length(guidance)<=5000),expires_at timestamptz,total_cents bigint not null default 0 check(total_cents between 0 and 99999999999),
 accepted_at timestamptz,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(tenant_id,id),foreign key(tenant_id,person_id) references public.care_people(tenant_id,id),
 foreign key(tenant_id,appointment_id) references public.care_appointments(tenant_id,id)
);
alter table public.care_appointments add constraint care_appointments_quote_fk foreign key(tenant_id,quote_id) references public.care_quotes(tenant_id,id);
create table public.care_quote_items(
 tenant_id uuid not null,quote_id uuid not null,position integer not null check(position between 0 and 99),name text not null check(length(btrim(name)) between 1 and 200),
 quantity_milli bigint not null check(quantity_milli between 1 and 1000000000000),unit_price_cents bigint not null check(unit_price_cents between 0 and 99999999999),
 primary key(tenant_id,quote_id,position),foreign key(tenant_id,quote_id) references public.care_quotes(tenant_id,id) on delete cascade
);
create table public.care_quote_materials(
 tenant_id uuid not null,quote_id uuid not null,item_id uuid not null,quantity_milli bigint not null check(quantity_milli between 1 and 1000000000),
 primary key(tenant_id,quote_id,item_id),foreign key(tenant_id,quote_id) references public.care_quotes(tenant_id,id) on delete cascade
);
create table public.care_reservations(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid),
 quote_id uuid,item_id uuid not null,appointment_id uuid,quantity_milli bigint not null check(quantity_milli>0),
 state text not null check(state in ('reserved','consumed','released')),created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 check((quote_id is null)<>(appointment_id is null)),unique(tenant_id,id),
 foreign key(tenant_id,quote_id) references public.care_quotes(tenant_id,id),
 foreign key(tenant_id,appointment_id) references public.care_appointments(tenant_id,id)
);
create index care_reservations_active_idx on public.care_reservations(tenant_id,item_id) where state='reserved';
create table public.care_charges(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid),person_id uuid not null,
 appointment_id uuid,quote_id uuid,financeiro_id uuid,amount_cents bigint not null check(amount_cents>0),
 status text not null default 'pending' check(status in ('pending','paid','cancelled','refunded','credit_retained')),
 payment_method text,paid_at timestamptz,cancel_reason text,refund_financeiro_id uuid,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 check((appointment_id is null)<>(quote_id is null)),unique(tenant_id,id),unique(financeiro_id),
 foreign key(tenant_id,person_id) references public.care_people(tenant_id,id),
 foreign key(tenant_id,appointment_id) references public.care_appointments(tenant_id,id),
 foreign key(tenant_id,quote_id) references public.care_quotes(tenant_id,id)
);
alter table public.financeiro add column if not exists care_charge_id uuid;
alter table public.financeiro add column if not exists care_refund_charge_id uuid;
create unique index if not exists financeiro_care_charge_unique on public.financeiro(care_charge_id) where care_charge_id is not null;
create unique index if not exists financeiro_care_refund_charge_unique on public.financeiro(care_refund_charge_id) where care_refund_charge_id is not null;
alter table public.care_charges add constraint care_charges_finance_fk foreign key(financeiro_id) references public.financeiro(id);
alter table public.care_charges add constraint care_charges_refund_finance_fk foreign key(refund_financeiro_id) references public.financeiro(id);
create table public.care_actions(
 tenant_id uuid not null check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid),request_id uuid not null,actor_id uuid,person_id uuid,
 action text not null,payload jsonb not null,result jsonb not null,created_at timestamptz not null default now(),
 primary key(tenant_id,request_id)
);
create table public.care_audit(
 id bigint generated always as identity primary key,tenant_id uuid not null check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid),
 actor_id uuid,person_id uuid,action text not null,record_type text not null,record_id uuid,created_at timestamptz not null default now()
);
create table public.care_otp(
 tenant_id uuid not null check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid),phone text not null,code_hash text not null,
 expires_at timestamptz not null,attempts integer not null default 0 check(attempts between 0 and 5),created_at timestamptz not null default now(),
 primary key(tenant_id,phone)
);
create table public.care_otp_limits(
 tenant_id uuid not null,phone text not null,window_started_at timestamptz not null,sends integer not null,last_sent_at timestamptz not null,
 primary key(tenant_id,phone)
);
create table public.care_otp_ip_limits(
 tenant_id uuid not null,ip_hash text not null,window_started_at timestamptz not null,sends integer not null,
 primary key(tenant_id,ip_hash)
);
create table public.care_sessions(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null check(tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid),
 person_id uuid not null,phone text not null,token_hash text not null unique,expires_at timestamptz not null,revoked_at timestamptz,created_at timestamptz not null default now(),
 foreign key(tenant_id,person_id) references public.care_people(tenant_id,id)
);
create table public.care_legacy_imports(
 tenant_id uuid not null,legacy_id uuid not null,kind text not null check(kind in ('person','appointment')),care_id uuid not null,created_at timestamptz not null default now(),
 primary key(tenant_id,legacy_id,kind),unique(tenant_id,care_id,kind)
);

do $$ declare t text; begin
 foreach t in array array['care_settings','care_people','care_identities','care_services','care_service_materials','care_appointments','care_blocks','care_notes','care_quotes','care_quote_items','care_quote_materials','care_reservations','care_charges','care_actions','care_audit','care_otp','care_otp_limits','care_otp_ip_limits','care_sessions','care_legacy_imports'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
 end loop;
end $$;
revoke all on public.financeiro from public,anon;

-- Existing stock endpoints and stock RPC are allowed to change physical stock
-- only while the remaining physical balance still covers active reservations.
create or replace function public.care_guard_stock_reservations() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare house uuid;v_item_id uuid;reserved bigint;scale int;physical bigint;
begin
 if tg_table_name='piloto_estoque_itens' then
  if tg_op='INSERT' then v_item_id:=new.item_id;else v_item_id:=old.item_id;end if;
  select 'fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid into house from public.almoxarifado a where a.id=v_item_id and (a.tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid or a.lider_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid);
 else
  v_item_id:=old.id;
  if old.tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid or old.lider_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid then house:='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid;end if;
 end if;
 if house is distinct from 'fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid then if tg_op='DELETE' then return old;end if;return new;end if;
 perform pg_advisory_xact_lock(hashtextextended(house::text||':pilot-stock',0));
 select coalesce(sum(quantity_milli),0) into reserved from public.care_reservations r where r.tenant_id=house and r.item_id=v_item_id and r.state='reserved';
 if reserved>0 then
  if tg_op='DELETE' then raise exception 'Item com materiais reservados não pode ser removido' using errcode='23505';end if;
  if tg_table_name='piloto_estoque_itens' then
   if tg_op='INSERT' then
    if new.arquivado or new.tenant_id<>house or new.escala<>1 or new.unidade<>'un.' then raise exception 'Preserve os materiais já reservados' using errcode='23505';end if;
   elsif new.arquivado or new.item_id<>old.item_id or new.tenant_id is distinct from old.tenant_id or new.unidade is distinct from old.unidade or new.escala is distinct from old.escala then raise exception 'Preserve o cadastro dos materiais reservados' using errcode='23505';end if;
  else
   if new.id<>old.id or new.tenant_id is distinct from old.tenant_id or new.lider_id is distinct from old.lider_id then raise exception 'Material reservado não pode mudar de casa' using errcode='23505';end if;
   select coalesce(escala,1) into scale from public.piloto_estoque_itens where piloto_estoque_itens.item_id=v_item_id;
   physical:=round(coalesce(new.quantidade_atual,0)::numeric*1000/coalesce(scale,1));
   if physical<reserved then raise exception 'O saldo ficaria abaixo dos materiais reservados' using errcode='23505';end if;
  end if;
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;

drop trigger if exists care_stock_balance_guard on public.almoxarifado;
create trigger care_stock_balance_guard before update or delete on public.almoxarifado for each row execute function public.care_guard_stock_reservations();
drop trigger if exists care_stock_archive_guard on public.piloto_estoque_itens;
create trigger care_stock_archive_guard before insert or update or delete on public.piloto_estoque_itens for each row execute function public.care_guard_stock_reservations();

create or replace function public.care_can_manage(p_tenant uuid,p_actor uuid,p_module text,p_level text default 'gerenciar') returns boolean
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare h record;c record;f record;
begin
 if p_tenant is distinct from 'fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid or p_actor is null then return false;end if;
 select id,is_blocked,deleted_at into h from public.perfil_lider where id=p_tenant;
 if not found or h.deleted_at is not null or coalesce(h.is_blocked,false) then return false;end if;
 if p_actor=p_tenant then return true;end if;
 select ativo,filho_id,permissoes into c from public.piloto_coadministradores where tenant_id=p_tenant and user_id=p_actor;
 if not found or not c.ativo or coalesce(c.permissoes->>p_module,'') not in ('visualizar','gerenciar') or (p_level='gerenciar' and c.permissoes->>p_module<>'gerenciar') then return false;end if;
 select id,user_id,tenant_id,lider_id,status into f from public.filhos_de_santo where id=c.filho_id;
 return found and f.user_id=p_actor and (f.tenant_id=p_tenant or f.lider_id=p_tenant)
  and lower(coalesce(f.status,'')) not in ('inativo','bloqueado','excluido','excluído');
end $$;

create or replace function public.care_slot_is_open(p_tenant uuid,p_starts timestamptz,p_ends timestamptz) returns boolean
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare s public.care_settings; local_start timestamp; local_end timestamp; slot jsonb; opens timestamp; closes timestamp;
begin
 select * into s from public.care_settings where tenant_id=p_tenant and enabled;
 if not found then return false;end if;
 local_start:=p_starts at time zone s.timezone;local_end:=p_ends at time zone s.timezone;
 for slot in select value from jsonb_array_elements(s.weekly_hours) loop
  if (slot->>'weekday')::int=extract(dow from local_start)::int then
   begin
    opens:=date_trunc('day',local_start)+(slot->>'start')::time;
    closes:=date_trunc('day',local_start)+(slot->>'end')::time;
   exception when others then continue;
   end;
   if local_start>=opens and local_end<=closes and date_trunc('day',local_start)=date_trunc('day',local_end) then return true;end if;
  end if;
 end loop;
 return false;
end $$;

create or replace function public.care_item_stock(p_tenant uuid,p_item uuid) returns table(id uuid,name text,unit text,physical_milli bigint,reserved_milli bigint,available_milli bigint)
language sql stable security definer set search_path=public,pg_temp as $$
 select a.id,a.item,coalesce(m.unidade,'un.'),round(coalesce(a.quantidade_atual,0)::numeric*1000/coalesce(m.escala,1))::bigint,
  coalesce((select sum(r.quantity_milli) from public.care_reservations r where r.tenant_id=p_tenant and r.item_id=a.id and r.state='reserved'),0)::bigint,
  (round(coalesce(a.quantidade_atual,0)::numeric*1000/coalesce(m.escala,1))::bigint-
   coalesce((select sum(r.quantity_milli) from public.care_reservations r where r.tenant_id=p_tenant and r.item_id=a.id and r.state='reserved'),0))::bigint
 from public.almoxarifado a left join public.piloto_estoque_itens m on m.item_id=a.id
 where (a.tenant_id=p_tenant or a.lider_id=p_tenant) and not coalesce(m.arquivado,false) and a.id=p_item
$$;

-- Transactions are serialized per house, with a shared stock lock respected by
-- the existing inventory writer. Context cannot be forged by a public RPC.
create table public.care_write_context(transaction_id bigint primary key,tenant_id uuid not null,request_id uuid not null);
alter table public.care_write_context enable row level security;
revoke all on public.care_write_context from public,anon,authenticated;

create or replace function public.care_guard_finance_write() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare linked uuid; house uuid;
begin
 if tg_op='INSERT' then linked:=coalesce(new.care_charge_id,new.care_refund_charge_id);house:=new.tenant_id;
 elsif tg_op='DELETE' then linked:=coalesce(old.care_charge_id,old.care_refund_charge_id);house:=old.tenant_id;
 else linked:=coalesce(old.care_charge_id,old.care_refund_charge_id,new.care_charge_id,new.care_refund_charge_id);house:=old.tenant_id;
 end if;
 if linked is not null then
  if not exists(select 1 from public.care_write_context c join public.care_actions a on a.tenant_id=c.tenant_id and a.request_id=c.request_id
    where c.transaction_id=txid_current() and c.tenant_id=house)
   then raise exception 'Corrija este lançamento pelo atendimento de origem' using errcode='42501';end if;
  if tg_op='DELETE' then raise exception 'O histórico financeiro deve ser preservado' using errcode='42501';end if;
  if tg_op='UPDATE' and (new.care_charge_id is distinct from old.care_charge_id or new.care_refund_charge_id is distinct from old.care_refund_charge_id or new.tenant_id is distinct from old.tenant_id)
   then raise exception 'O vínculo financeiro é imutável' using errcode='42501';end if;
  if not exists(select 1 from public.care_charges where id=linked and tenant_id=house) then raise exception 'Cobrança inválida' using errcode='42501';end if;
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
drop trigger if exists care_finance_write_guard on public.financeiro;
create trigger care_finance_write_guard before insert or update or delete on public.financeiro for each row execute function public.care_guard_finance_write();

create or replace function public.care_charge_create(p_tenant uuid,p_person uuid,p_appointment uuid,p_quote uuid,p_amount bigint) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare charge uuid;entry uuid;
begin
 if coalesce(p_amount,0)=0 then return null;end if;
 insert into public.care_charges(tenant_id,person_id,appointment_id,quote_id,amount_cents)
 values(p_tenant,p_person,p_appointment,p_quote,p_amount) returning id into charge;
 insert into public.financeiro(tenant_id,lider_id,tipo,valor,categoria,data,descricao,status,lancamento_manual,care_charge_id)
 values(p_tenant,p_tenant,'entrada',p_amount/100.0,case when p_quote is null then 'Consultas' else 'Trabalhos' end,
 (now() at time zone 'America/Sao_Paulo')::date,case when p_quote is null then 'Atendimento' else 'Trabalho' end,'pendente',true,charge) returning id into entry;
 update public.care_charges set financeiro_id=entry where id=charge;
 return charge;
end $$;

create or replace function public.care_consume(p_tenant uuid,p_quote uuid,p_appointment uuid,p_items jsonb) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare m jsonb;s record;a public.almoxarifado;qty bigint;remaining bigint;scale int;unit_name text;
begin
 if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Confira o consumo de materiais' using errcode='22023';end if;
 if exists(select 1 from jsonb_array_elements(p_items) x group by x->>'item_id' having count(*)>1) then raise exception 'Material repetido' using errcode='22023';end if;
 -- Release this execution's reservations before checking the real consumption.
 update public.care_reservations set state='released',updated_at=now() where tenant_id=p_tenant and state='reserved'
 and (p_quote is not null and quote_id=p_quote or p_appointment is not null and appointment_id=p_appointment);
 for m in select value from jsonb_array_elements(p_items) loop
  qty:=(m->>'quantity_milli')::bigint;
  if qty is null or qty<0 then raise exception 'Quantidade de consumo inválida' using errcode='22023';end if;
  if qty=0 then continue;end if;
  select * into s from public.care_item_stock(p_tenant,(m->>'item_id')::uuid);
  if not found or qty>s.available_milli then raise exception 'Material insuficiente para este consumo' using errcode='23514';end if;
  if s.unit not in ('kg','L','m') and qty%1000<>0 then raise exception 'Este material exige unidades inteiras' using errcode='22023';end if;
  select * into a from public.almoxarifado where id=s.id for update;
  select escala,unidade into scale,unit_name from public.piloto_estoque_itens where item_id=s.id;
  scale:=coalesce(scale,1);unit_name:=coalesce(unit_name,'un.');remaining:=s.physical_milli-qty;
  update public.almoxarifado set quantidade_atual=remaining::numeric*scale/1000 where id=s.id;
  insert into public.piloto_estoque_movimentos(id,tenant_id,item_ref,nome,unidade,tipo,antes,depois,motivo)
   values(gen_random_uuid(),p_tenant,s.id,a.item,unit_name,'out',s.physical_milli,remaining,'Consumo de atendimento');
  insert into public.care_reservations(tenant_id,quote_id,appointment_id,item_id,quantity_milli,state)
   values(p_tenant,p_quote,p_appointment,s.id,qty,'consumed');
 end loop;
end $$;

create or replace function public.care_mutate(p_actor uuid,p_tenant uuid,p_request uuid,p_action text,p_input jsonb,p_person uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare i jsonb:=p_input;prior public.care_actions;r jsonb;pid uuid;sid uuid;qid uuid;aid uuid;rid uuid;cid uuid;
 person public.care_people;svc public.care_services;ap public.care_appointments;q public.care_quotes;ch public.care_charges;
 m jsonb;stock record;legacy public.gestao_registros;t0 timestamptz;t1 timestamptz;amount bigint;qty bigint;total numeric;ver int;payment date;entry uuid;module_name text;can_finance boolean;
begin
 if p_tenant is distinct from 'fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid or p_request is null or jsonb_typeof(i) is distinct from 'object' or (p_actor is null)=(p_person is null)
  then raise exception 'Operação ou identidade inválida' using errcode='42501';end if;
 if not exists(select 1 from public.care_settings where tenant_id=p_tenant and enabled) and not(p_action='settings.save' and p_actor=p_tenant)
  then raise exception 'Módulo indisponível' using errcode='55000';end if;
 module_name:=case when p_action='note.save' then 'care_records' when p_action like 'charge.%' then 'finance' else 'care' end;
 if p_actor is not null and not public.care_can_manage(p_tenant,p_actor,module_name,'gerenciar') then raise exception 'Permissão necessária não concedida' using errcode='42501';end if;
 if p_action in ('settings.save','identity.link') and p_actor is distinct from p_tenant then raise exception 'Ação exclusiva do titular' using errcode='42501';end if;
 if p_person is not null then
  if p_action not in ('appointment.book','appointment.reschedule','appointment.cancel','quote.approve','quote.reject')
   or not exists(select 1 from public.care_people p join public.care_identities x on x.tenant_id=p.tenant_id and x.person_id=p.id and x.active
    where p.id=p_person and p.tenant_id=p_tenant and p.active and x.verified_at is not null)
   then raise exception 'Acesso do consulente inválido' using errcode='42501';end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_tenant::text||':care-domain',0));
 perform pg_advisory_xact_lock(hashtextextended(p_tenant::text||':care-agenda',0));
 perform pg_advisory_xact_lock(hashtextextended(p_tenant::text||':pilot-stock',0));
 select * into prior from public.care_actions where tenant_id=p_tenant and request_id=p_request;
 if found then
  if prior.actor_id is distinct from p_actor or prior.person_id is distinct from p_person or prior.action<>p_action or prior.payload<>i then raise exception 'Identificador já utilizado' using errcode='23505';end if;
  return prior.result||jsonb_build_object('replayed',true);
 end if;
 insert into public.care_actions values(p_tenant,p_request,p_actor,p_person,p_action,i,'{}',now());
 insert into public.care_write_context values(txid_current(),p_tenant,p_request);
 can_finance:=public.care_can_manage(p_tenant,p_actor,'finance','gerenciar');
 case p_action
 when 'person.save' then
  rid:=nullif(i->>'id','')::uuid;
  if length(btrim(coalesce(i->>'name',''))) not between 2 and 160 or length(coalesce(i->>'city',''))>200 or length(coalesce(i->>'source',''))>500 or length(coalesce(i->>'email',''))>254 or length(coalesce(i->>'phone',''))>25
   then raise exception 'Confira o cadastro' using errcode='22023';end if;
  if nullif(i->>'birth_date','')::date>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'Nascimento não pode estar no futuro' using errcode='22023';end if;
  if rid is null then
   insert into public.care_people(tenant_id,name,birth_date,city,phone,email,source) values(p_tenant,btrim(i->>'name'),nullif(i->>'birth_date','')::date,i->>'city',i->>'phone',i->>'email',i->>'source') returning id into rid;
  else
   update public.care_people set name=btrim(i->>'name'),birth_date=nullif(i->>'birth_date','')::date,city=i->>'city',phone=i->>'phone',email=i->>'email',source=i->>'source',active=coalesce((i->>'active')::boolean,active),version=version+1,updated_at=now()
    where tenant_id=p_tenant and id=rid and version=(i->>'version')::int returning id into rid;
   if rid is null then raise exception 'Cadastro alterado' using errcode='23505';end if;
  end if;
  r:=jsonb_build_object('id',rid);
 when 'identity.link' then
  pid:=(i->>'person_id')::uuid;
  if coalesce(i->>'phone','') !~ '^\+[1-9][0-9]{7,14}$' or not exists(select 1 from public.care_people where id=pid and tenant_id=p_tenant and active) then raise exception 'Pessoa ou telefone inválido' using errcode='22023';end if;
  update public.care_sessions set revoked_at=now() where tenant_id=p_tenant and (phone=i->>'phone' or person_id=pid);
  update public.care_identities set active=false where tenant_id=p_tenant and person_id=pid and phone<>i->>'phone';
  insert into public.care_identities(tenant_id,phone,person_id) values(p_tenant,i->>'phone',pid)
   on conflict(tenant_id,phone) do update set person_id=excluded.person_id,active=true,verified_at=now();
  r:=jsonb_build_object('person_id',pid);
 when 'service.save' then
  rid:=nullif(i->>'id','')::uuid;
  if rid is null then insert into public.care_services(tenant_id,name,description,duration_minutes,price_cents,public_booking,active)
   values(p_tenant,btrim(i->>'name'),coalesce(i->>'description',''),(i->>'duration_minutes')::int,nullif(i->>'price_cents','')::bigint,coalesce((i->>'public_booking')::boolean,false),coalesce((i->>'active')::boolean,true)) returning id into rid;
  else update public.care_services set name=btrim(i->>'name'),description=coalesce(i->>'description',''),duration_minutes=(i->>'duration_minutes')::int,price_cents=nullif(i->>'price_cents','')::bigint,public_booking=coalesce((i->>'public_booking')::boolean,false),active=coalesce((i->>'active')::boolean,true),version=version+1,updated_at=now()
   where tenant_id=p_tenant and id=rid and version=(i->>'version')::int returning id into rid;
   if rid is null then raise exception 'Serviço alterado' using errcode='23505';end if;
  end if;
  delete from public.care_service_materials where tenant_id=p_tenant and service_id=rid;
  for m in select value from jsonb_array_elements(coalesce(i->'materials','[]')) loop
   select * into stock from public.care_item_stock(p_tenant,(m->>'item_id')::uuid);qty:=(m->>'quantity_milli')::bigint;
   if not found or qty is null or qty<=0 or stock.unit not in ('kg','L','m') and qty%1000<>0 then raise exception 'Material inválido' using errcode='22023';end if;
   insert into public.care_service_materials values(p_tenant,stock.id,rid,qty);
  end loop;
  r:=jsonb_build_object('id',rid);
 when 'settings.save' then
  if jsonb_typeof(i->'weekly_hours') is distinct from 'array' then raise exception 'Horários inválidos' using errcode='22023';end if;
  for m in select value from jsonb_array_elements(i->'weekly_hours') loop
   if coalesce((m->>'weekday')::int,-1) not between 0 and 6 or coalesce(m->>'start','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(m->>'end','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or m->>'start'>=m->>'end' then raise exception 'Confira os dias e horários' using errcode='22023';end if;
  end loop;
  update public.care_settings set enabled=coalesce((i->>'enabled')::boolean,enabled),weekly_hours=i->'weekly_hours',version=version+1,updated_at=now() where tenant_id=p_tenant;
  r:=jsonb_build_object('saved',true);
 when 'block.save' then
  rid:=coalesce(nullif(i->>'id','')::uuid,gen_random_uuid());t0:=(i->>'starts_at')::timestamptz;t1:=(i->>'ends_at')::timestamptz;
  if exists(select 1 from public.care_appointments where tenant_id=p_tenant and status in ('confirmed','in_progress') and starts_at<t1 and ends_at>t0) then raise exception 'Existe atendimento neste horário' using errcode='23P01';end if;
  insert into public.care_blocks values(rid,p_tenant,t0,t1,coalesce(i->>'reason','')) on conflict(id) do update set starts_at=excluded.starts_at,ends_at=excluded.ends_at,reason=excluded.reason where care_blocks.tenant_id=p_tenant;
  r:=jsonb_build_object('id',rid);
 when 'block.remove' then delete from public.care_blocks where id=(i->>'id')::uuid and tenant_id=p_tenant;r:=jsonb_build_object('removed',found);
 when 'appointment.book' then
  pid:=coalesce(p_person,(i->>'person_id')::uuid);sid:=nullif(i->>'service_id','')::uuid;qid:=nullif(i->>'quote_id','')::uuid;t0:=(i->>'starts_at')::timestamptz;
  if not exists(select 1 from public.care_people where id=pid and tenant_id=p_tenant and active) then raise exception 'Consulente inválido' using errcode='42501';end if;
  if qid is not null then
   if p_person is not null then raise exception 'A equipe agenda a execução dos trabalhos' using errcode='42501';end if;
   select * into q from public.care_quotes where id=qid and tenant_id=p_tenant and person_id=pid and status='approved';
   if not found or exists(select 1 from public.care_appointments where quote_id=qid and status<>'cancelled') then raise exception 'Trabalho não disponível para agendamento' using errcode='23505';end if;
   t1:=t0+interval '1 hour';amount:=0;sid:=null;
  else
   select * into svc from public.care_services where id=sid and tenant_id=p_tenant and active and (p_person is null or public_booking);
   if not found then raise exception 'Serviço indisponível' using errcode='22023';end if;
   t1:=t0+make_interval(mins=>svc.duration_minutes);amount:=svc.price_cents;
  end if;
  if t0<=now() or not public.care_slot_is_open(p_tenant,t0,t1) or exists(select 1 from public.care_appointments where tenant_id=p_tenant and status in ('confirmed','in_progress') and starts_at<t1 and ends_at>t0) or exists(select 1 from public.care_blocks where tenant_id=p_tenant and starts_at<t1 and ends_at>t0) then raise exception 'Horário indisponível' using errcode='23P01';end if;
  if nullif(i->>'return_of','') is not null and not exists(select 1 from public.care_appointments where id=(i->>'return_of')::uuid and person_id=pid and tenant_id=p_tenant) then raise exception 'Retorno inválido' using errcode='42501';end if;
  insert into public.care_appointments(tenant_id,person_id,service_id,quote_id,return_of,starts_at,ends_at) values(p_tenant,pid,sid,qid,nullif(i->>'return_of','')::uuid,t0,t1) returning id into aid;
  -- Snapshot the expected consultation materials; work materials were reserved on approval.
  if qid is null then
   for m in select to_jsonb(x) from public.care_service_materials x where tenant_id=p_tenant and service_id=sid loop
    select * into stock from public.care_item_stock(p_tenant,(m->>'item_id')::uuid);
    if not found or stock.available_milli<(m->>'quantity_milli')::bigint then raise exception 'Materiais indisponíveis para este atendimento' using errcode='23514';end if;
    insert into public.care_reservations(tenant_id,appointment_id,item_id,quantity_milli,state) values(p_tenant,aid,stock.id,(m->>'quantity_milli')::bigint,'reserved');
   end loop;
   cid:=public.care_charge_create(p_tenant,pid,aid,null,amount);
  end if;
  rid:=aid;r:=jsonb_build_object('id',aid,'charge_id',cid);
 when 'appointment.reschedule' then
  select * into ap from public.care_appointments where id=(i->>'id')::uuid and tenant_id=p_tenant for update;
  if not found or ap.status<>'confirmed' or ap.version<>(i->>'version')::int then raise exception 'Agendamento alterado' using errcode='23505';end if;
  if p_person is not null and (ap.person_id<>p_person or ap.starts_at<now()+interval '24 hours') then raise exception 'Solicite a alteração à equipe' using errcode='42501';end if;
  t0:=(i->>'starts_at')::timestamptz;t1:=t0+(ap.ends_at-ap.starts_at);
  if t0<=now() or not public.care_slot_is_open(p_tenant,t0,t1) or exists(select 1 from public.care_appointments where tenant_id=p_tenant and id<>ap.id and status in ('confirmed','in_progress') and starts_at<t1 and ends_at>t0) or exists(select 1 from public.care_blocks where tenant_id=p_tenant and starts_at<t1 and ends_at>t0) then raise exception 'Horário indisponível' using errcode='23P01';end if;
  update public.care_appointments set starts_at=t0,ends_at=t1,version=version+1,updated_at=now() where id=ap.id;rid:=ap.id;r:=jsonb_build_object('id',rid);
 when 'appointment.status','appointment.cancel' then
  select * into ap from public.care_appointments where id=(i->>'id')::uuid and tenant_id=p_tenant for update;
  if not found or ap.version is distinct from (i->>'version')::int then raise exception 'Agendamento alterado' using errcode='23505';end if;
  if p_person is not null and (ap.person_id<>p_person or ap.starts_at<now()+interval '24 hours' or ap.status<>'confirmed') then raise exception 'Solicite o cancelamento à equipe' using errcode='42501';end if;
  if ap.status not in ('confirmed','in_progress') then raise exception 'Atendimento já encerrado' using errcode='23505';end if;
  if p_action='appointment.cancel' then i:=i||'{"status":"cancelled"}';end if;
  if i->>'status' not in ('in_progress','completed','no_show','cancelled') then raise exception 'Situação inválida' using errcode='22023';end if;
  if i->>'status'='completed' and ap.quote_id is not null then raise exception 'Conclua a execução pela área Trabalhos, conferindo os materiais' using errcode='22023';end if;
  if i->>'status'='completed' and ap.quote_id is null then perform public.care_consume(p_tenant,null,ap.id,coalesce(i->'consumption','[]'));
  elsif i->>'status' in ('cancelled','no_show') then
   if exists(select 1 from public.care_charges where appointment_id=ap.id and status='paid') then raise exception 'Registre o tratamento do valor recebido antes de cancelar' using errcode='23505';end if;
   update public.care_reservations set state='released' where appointment_id=ap.id and state='reserved';
   update public.care_charges set status='cancelled',cancel_reason=coalesce(i->>'reason','Atendimento não realizado') where appointment_id=ap.id and status='pending';
   update public.financeiro set status='cancelado' where care_charge_id in(select id from public.care_charges where appointment_id=ap.id and status='cancelled');
  end if;
  update public.care_appointments set status=i->>'status',version=version+1,updated_at=now() where id=ap.id;rid:=ap.id;r:=jsonb_build_object('id',rid);
 when 'note.save' then
  pid:=(i->>'person_id')::uuid;aid:=nullif(i->>'appointment_id','')::uuid;rid:=nullif(i->>'id','')::uuid;
  if not exists(select 1 from public.care_people where id=pid and tenant_id=p_tenant) or aid is not null and not exists(select 1 from public.care_appointments where id=aid and tenant_id=p_tenant and person_id=pid) then raise exception 'Vínculo do prontuário inválido' using errcode='42501';end if;
  if rid is null then insert into public.care_notes(tenant_id,person_id,appointment_id,entity,private_notes,guidance,suggested_work,shared,author_id)
   values(p_tenant,pid,aid,coalesce(i->>'entity',''),coalesce(i->>'private_notes',''),coalesce(i->>'guidance',''),coalesce(i->>'suggested_work',''),coalesce((i->>'shared')::boolean,false),p_actor) returning id into rid;
  else update public.care_notes set entity=coalesce(i->>'entity',''),private_notes=coalesce(i->>'private_notes',''),guidance=coalesce(i->>'guidance',''),suggested_work=coalesce(i->>'suggested_work',''),shared=coalesce((i->>'shared')::boolean,false),version=version+1,updated_at=now()
   where id=rid and tenant_id=p_tenant and person_id=pid and version=(i->>'version')::int returning id into rid;
   if rid is null then raise exception 'Prontuário alterado' using errcode='23505';end if;
  end if;r:=jsonb_build_object('id',rid);
 when 'quote.save' then
  rid:=nullif(i->>'id','')::uuid;pid:=(i->>'person_id')::uuid;ver:=1;
  if not exists(select 1 from public.care_people where id=pid and tenant_id=p_tenant and active) then raise exception 'Consulente inválido' using errcode='42501';end if;
  aid:=nullif(i->>'appointment_id','')::uuid;
  if aid is not null and not exists(select 1 from public.care_appointments where id=aid and tenant_id=p_tenant and person_id=pid) then raise exception 'Atendimento inválido' using errcode='42501';end if;
  if rid is not null then
   select * into q from public.care_quotes where id=rid and tenant_id=p_tenant for update;
   if not found or q.version is distinct from (i->>'version')::int or q.status not in ('draft','sent') or q.person_id<>pid then raise exception 'Orçamento não pode ser revisado' using errcode='23505';end if;
   ver:=q.version+1;
   update public.care_quotes set status='superseded' where id=q.id;
  end if;
  insert into public.care_quotes(tenant_id,person_id,appointment_id,version,guidance,expires_at)
   values(p_tenant,pid,aid,ver,coalesce(i->>'guidance',''),nullif(i->>'expires_at','')::timestamptz) returning id into rid;
  if jsonb_typeof(i->'items') is distinct from 'array' or jsonb_array_length(i->'items') not between 1 and 100 then raise exception 'Inclua itens no orçamento' using errcode='22023';end if;
  total:=0;ver:=0;
  for m in select value from jsonb_array_elements(i->'items') loop
   if (m->>'quantity')::numeric<=0 or (m->>'quantity')::numeric*1000<>trunc((m->>'quantity')::numeric*1000) then raise exception 'Quantidade inválida' using errcode='22023';end if;
   insert into public.care_quote_items values(p_tenant,rid,ver,m->>'name',((m->>'quantity')::numeric*1000)::bigint,(m->>'unit_price_cents')::bigint);
   total:=total+round((m->>'quantity')::numeric*(m->>'unit_price_cents')::numeric);ver:=ver+1;
  end loop;
  update public.care_quotes set total_cents=total where id=rid;
  for m in select value from jsonb_array_elements(coalesce(i->'materials','[]')) loop
   select * into stock from public.care_item_stock(p_tenant,(m->>'item_id')::uuid);qty:=(m->>'quantity_milli')::bigint;
   if not found or qty is null or qty<=0 or stock.unit not in ('kg','L','m') and qty%1000<>0 then raise exception 'Material inválido' using errcode='22023';end if;
   insert into public.care_quote_materials values(p_tenant,rid,stock.id,qty);
  end loop;r:=jsonb_build_object('id',rid);
 when 'quote.send','quote.approve','quote.reject','quote.cancel','quote.start','quote.complete' then
  select * into q from public.care_quotes where id=(i->>'id')::uuid and tenant_id=p_tenant for update;
  if not found or q.version is distinct from (i->>'version')::int or p_person is not null and q.person_id<>p_person then raise exception 'Orçamento alterado ou indisponível' using errcode='23505';end if;
  rid:=q.id;
  if p_action='quote.send' then
   if q.status<>'draft' or q.expires_at<=now() then raise exception 'Orçamento não pode ser enviado' using errcode='23505';end if;
   update public.care_quotes set status='sent' where id=q.id;
  elsif p_action in ('quote.approve','quote.reject') then
   if q.status<>'sent' or q.expires_at<=now() then raise exception 'Orçamento expirou ou foi atualizado' using errcode='23505';end if;
   if p_action='quote.approve' then
    for m in select to_jsonb(x) from public.care_quote_materials x where quote_id=q.id loop
     select * into stock from public.care_item_stock(p_tenant,(m->>'item_id')::uuid);
     if not found or stock.available_milli<(m->>'quantity_milli')::bigint then raise exception 'Material indisponível; entre em contato com a casa' using errcode='23514';end if;
     insert into public.care_reservations(tenant_id,quote_id,item_id,quantity_milli,state) values(p_tenant,q.id,stock.id,(m->>'quantity_milli')::bigint,'reserved');
    end loop;
    update public.care_quotes set status='approved',accepted_at=now() where id=q.id;
    cid:=public.care_charge_create(p_tenant,q.person_id,null,q.id,q.total_cents);
   else update public.care_quotes set status='rejected' where id=q.id;end if;
  elsif p_action='quote.cancel' then
   if q.status not in ('draft','sent','approved') or length(btrim(coalesce(i->>'reason','')))<3 then raise exception 'Informe o motivo do cancelamento' using errcode='22023';end if;
   if exists(select 1 from public.care_charges where quote_id=q.id and status='paid') then raise exception 'Registre o tratamento do valor recebido antes de cancelar' using errcode='23505';end if;
   update public.care_reservations set state='released' where quote_id=q.id and state='reserved';
   update public.care_charges set status='cancelled',cancel_reason=i->>'reason' where quote_id=q.id and status='pending';
   update public.financeiro set status='cancelado' where care_charge_id in(select id from public.care_charges where quote_id=q.id and status='cancelled');
   update public.care_appointments set status='cancelled',version=version+1 where quote_id=q.id and status='confirmed';
   update public.care_quotes set status='cancelled' where id=q.id;
  elsif p_action='quote.start' then
   if q.status<>'approved' then raise exception 'Orçamento não aprovado' using errcode='23505';end if;
   update public.care_quotes set status='executing' where id=q.id;
  else
   if q.status not in ('approved','executing') then raise exception 'Trabalho já encerrado' using errcode='23505';end if;
   perform public.care_consume(p_tenant,q.id,null,i->'consumption');
   update public.care_quotes set status='completed' where id=q.id;
   update public.care_appointments set status='completed',version=version+1 where quote_id=q.id and status in ('confirmed','in_progress');
  end if;
  update public.care_quotes set updated_at=now() where id=q.id;r:=jsonb_build_object('id',rid);
 when 'charge.receive','charge.cancel','charge.refund' then
  select * into ch from public.care_charges where id=(i->>'id')::uuid and tenant_id=p_tenant for update;
  if not found then raise exception 'Cobrança não encontrada' using errcode='42501';end if;
  rid:=ch.id;
  if p_action='charge.receive' then
   payment:=(i->>'payment_date')::date;
   if ch.status<>'pending' or (i->>'amount_cents')::bigint is distinct from ch.amount_cents or payment is null or payment>(now() at time zone 'America/Sao_Paulo')::date or length(btrim(coalesce(i->>'payment_method',''))) not between 2 and 80 then raise exception 'Confirme o valor integral, a forma e a data do recebimento' using errcode='22023';end if;
   update public.care_charges set status='paid',paid_at=payment::timestamp at time zone 'America/Sao_Paulo',payment_method=i->>'payment_method',updated_at=now() where id=ch.id;
   update public.financeiro set status='pago',data_pagamento=payment where id=ch.financeiro_id;
  else
   if ch.status not in ('pending','paid') or length(btrim(coalesce(i->>'reason',''))) not between 3 and 500 then raise exception 'Confira a cobrança e informe o motivo' using errcode='22023';end if;
   if ch.status='paid' then
    if coalesce(i->>'treatment','') not in ('refunded','credit_retained') then raise exception 'Informe o tratamento do valor recebido' using errcode='22023';end if;
    if i->>'treatment'='refunded' then
     insert into public.financeiro(tenant_id,lider_id,tipo,valor,categoria,data,data_pagamento,descricao,status,lancamento_manual,care_refund_charge_id)
     values(p_tenant,p_tenant,'saida',ch.amount_cents/100.0,'Devoluções',(now() at time zone 'America/Sao_Paulo')::date,(now() at time zone 'America/Sao_Paulo')::date,'Devolução de atendimento','pago',true,ch.id) returning id into entry;
    end if;
    update public.care_charges set status=i->>'treatment',refund_financeiro_id=entry,cancel_reason=i->>'reason',updated_at=now() where id=ch.id;
   else
    update public.care_charges set status='cancelled',cancel_reason=i->>'reason',updated_at=now() where id=ch.id;
    update public.financeiro set status='cancelado' where id=ch.financeiro_id;
   end if;
  end if;r:=jsonb_build_object('id',rid);
 when 'stock.correct' then
  if length(btrim(coalesce(i->>'reason','')))<3 then raise exception 'Informe o motivo da correção' using errcode='22023';end if;
  qid:=(i->>'quote_id')::uuid;
  if not exists(select 1 from public.care_quotes where id=qid and tenant_id=p_tenant and status='completed') then raise exception 'Trabalho concluído não encontrado' using errcode='42501';end if;
  for m in select value from jsonb_array_elements(i->'items') loop
   select * into stock from public.care_item_stock(p_tenant,(m->>'item_id')::uuid);qty:=(m->>'delta_milli')::bigint;
   if not found or qty=0 or qty is null or qty>stock.available_milli or stock.unit not in ('kg','L','m') and qty%1000<>0 then raise exception 'Correção inválida' using errcode='22023';end if;
   if qty<0 and -qty>coalesce((select sum(quantity_milli) from public.care_reservations where quote_id=qid and item_id=stock.id and state='consumed'),0) then raise exception 'Devolução excede o consumo registrado' using errcode='22023';end if;
   update public.almoxarifado set quantidade_atual=(stock.physical_milli-qty)::numeric*coalesce((select escala from public.piloto_estoque_itens where item_id=stock.id),1)/1000 where id=stock.id;
   insert into public.piloto_estoque_movimentos values(gen_random_uuid(),p_tenant,stock.id,stock.name,stock.unit,case when qty>0 then 'out' else 'in' end,stock.physical_milli,stock.physical_milli-qty,left(i->>'reason',500),now());
   if qty>0 then insert into public.care_reservations(tenant_id,quote_id,item_id,quantity_milli,state) values(p_tenant,qid,stock.id,qty,'consumed');
   else
    -- Reduce the recorded consumption so repeated corrections cannot return it twice.
    total:=-qty;
    for stock in select id,quantity_milli from public.care_reservations where quote_id=qid and item_id=(m->>'item_id')::uuid and state='consumed' order by id loop
     amount:=least(total,stock.quantity_milli);total:=total-amount;
     if amount=stock.quantity_milli then update public.care_reservations set state='released' where id=stock.id;
     else update public.care_reservations set quantity_milli=quantity_milli-amount where id=stock.id;end if;
     exit when total=0;
    end loop;
   end if;
  end loop;rid:=qid;r:=jsonb_build_object('id',rid);
 when 'legacy.import' then
  select * into legacy from public.gestao_registros where id=(i->>'legacy_id')::uuid and tenant_id=p_tenant and tipo in ('consulentes','atendimentos');
  if not found then raise exception 'Registro antigo não encontrado' using errcode='42501';end if;
  select care_id into rid from public.care_legacy_imports where tenant_id=p_tenant and legacy_id=legacy.id;
  if rid is null then
   if legacy.tipo='consulentes' then
    pid:=nullif(i->>'person_id','')::uuid;
    if pid is null then insert into public.care_people(tenant_id,name,phone,email,source,legacy_id) values(p_tenant,legacy.titulo,legacy.metadata->>'telefone',legacy.metadata->>'email',legacy.metadata->>'origem',legacy.id) returning id into pid;
    elsif not exists(select 1 from public.care_people where id=pid and tenant_id=p_tenant) then raise exception 'Pessoa inválida' using errcode='42501';end if;rid:=pid;
   else
    pid:=nullif(i->>'person_id','')::uuid;
    if pid is null or legacy.data_inicio is null or not exists(select 1 from public.care_people where id=pid and tenant_id=p_tenant) then raise exception 'Escolha a pessoa e confira a data original' using errcode='22023';end if;
    if exists(select 1 from public.care_appointments where tenant_id=p_tenant and status in ('confirmed','in_progress') and starts_at<coalesce(legacy.data_fim,legacy.data_inicio+interval '30 minutes') and ends_at>legacy.data_inicio) then raise exception 'Importação conflita com horário existente' using errcode='23P01';end if;
    insert into public.care_appointments(tenant_id,person_id,starts_at,ends_at,status,legacy_id) values(p_tenant,pid,legacy.data_inicio,coalesce(legacy.data_fim,legacy.data_inicio+interval '30 minutes'),case when legacy.status='realizado' then 'completed' when legacy.status='cancelado' then 'cancelled' else 'confirmed' end,legacy.id) returning id into rid;
   end if;
   insert into public.care_legacy_imports values(p_tenant,legacy.id,case when legacy.tipo='consulentes' then 'person' else 'appointment' end,rid,now());
  end if;r:=jsonb_build_object('id',rid);
 else raise exception 'Operação desconhecida' using errcode='22023';
 end case;
 r:=jsonb_build_object('data',r,'replayed',false);
 update public.care_actions set result=r where tenant_id=p_tenant and request_id=p_request;
 insert into public.care_audit(tenant_id,actor_id,person_id,action,record_type,record_id) values(p_tenant,p_actor,p_person,p_action,split_part(p_action,'.',1),rid);
 delete from public.care_write_context where transaction_id=txid_current();
 return r;
end $$;

-- Extend the installed permission functions without replacing their authorization rules.
-- Existing houses retain their current behavior; care scopes belong only to this pilot.
do $care_permissions$
declare signature text; definition text; extended text;
begin
 foreach signature in array array['public.piloto_tem_permissao(uuid,uuid,text,text)','public.piloto_salvar_permissoes_coadministrador(uuid,uuid,jsonb,boolean)'] loop
  if to_regprocedure(signature) is null then continue;end if;
  definition:=pg_get_functiondef(to_regprocedure(signature));
  if position('''care_records''' in definition)>0 then continue;end if;
  extended:=replace(definition,'''radar'']','''radar'',''care'',''care_records'']');
  if extended=definition then raise exception 'Permission definition changed; review care extension: %',signature;end if;
  if signature like '%piloto_tem_permissao(%' then
   extended:=replace(extended,'and p_acao in','and (p_modulo not in (''care'',''care_records'') or p_tenant=''fad75b91-d2eb-4805-b5a3-c19e8a073bed''::uuid) and p_acao in');
  else
   extended:=replace(extended,'for k,v in', 'if p_tenant is distinct from ''fad75b91-d2eb-4805-b5a3-c19e8a073bed''::uuid and (p_permissoes ? ''care'' or p_permissoes ? ''care_records'') then raise exception ''Módulo indisponível nesta casa'' using errcode=''42501'';end if; for k,v in');
  end if;
  if position('p_tenant=''fad75b91' in extended)=0 and position('p_tenant is distinct from ''fad75b91' in extended)=0 then raise exception 'Pilot permission guard not applied: %',signature;end if;
  execute extended;
 end loop;
end $care_permissions$;

create or replace function public.care_read(p_actor uuid,p_tenant uuid,p_resource text,p_id uuid default null,p_person uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare owner_access boolean;care_view boolean;records_view boolean;finance_view boolean;r jsonb;
begin
 if p_tenant is distinct from 'fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid then raise exception 'Casa fora do piloto' using errcode='42501';end if;
 owner_access:=public.care_can_manage(p_tenant,p_actor,'care','visualizar') and p_actor=p_tenant;
 care_view:=public.care_can_manage(p_tenant,p_actor,'care','visualizar') or (p_resource='stock' and public.care_can_manage(p_tenant,p_actor,'inventory','visualizar'));
 records_view:=public.care_can_manage(p_tenant,p_actor,'care_records','visualizar');
 finance_view:=public.care_can_manage(p_tenant,p_actor,'finance','visualizar');
 if p_resource in ('public','portal_overview') then
  if not exists(select 1 from public.care_settings s join public.perfil_lider h on h.id=s.tenant_id where s.tenant_id=p_tenant and s.enabled and not coalesce(h.is_blocked,false) and h.deleted_at is null) then raise exception 'Portal indisponível' using errcode='42501';end if;
  if p_resource='portal_overview' and (p_person is null or not exists(select 1 from public.care_people p join public.care_identities x on x.person_id=p.id and x.tenant_id=p.tenant_id where p.id=p_person and p.tenant_id=p_tenant and p.active and x.active and x.verified_at is not null)) then raise exception 'Sessão inválida' using errcode='42501';end if;
 elsif p_actor is null or not(care_view or records_view or finance_view) then raise exception 'Acesso negado' using errcode='42501';end if;
 if p_resource='public' then
  return jsonb_build_object('house',jsonb_build_object('name',(select nome_terreiro from public.perfil_lider where id=p_tenant)),
   'services',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'description',description,'duration_minutes',duration_minutes,'price_cents',price_cents,'public_booking',true,'active',true,'version',version) order by name) from public.care_services where tenant_id=p_tenant and active and public_booking),'[]'),
   'settings',(select jsonb_build_object('timezone',timezone,'weekly_hours',weekly_hours) from public.care_settings where tenant_id=p_tenant));
 elsif p_resource='portal_overview' then
  return jsonb_build_object('person',(select jsonb_build_object('id',id,'name',name,'phone',phone,'email',email) from public.care_people where id=p_person and tenant_id=p_tenant),
   'appointments',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'service_id',a.service_id,'starts_at',a.starts_at,'ends_at',a.ends_at,'status',a.status,'version',a.version,'service_name',coalesce(s.name,'Execução de trabalho')) order by a.starts_at desc) from public.care_appointments a left join public.care_services s on s.id=a.service_id where a.tenant_id=p_tenant and a.person_id=p_person),'[]'),
   'quotes',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'version',q.version,'status',q.status,'guidance',q.guidance,'expires_at',q.expires_at,'total_cents',q.total_cents,'items',coalesce((select jsonb_agg(jsonb_build_object('name',x.name,'quantity',x.quantity_milli/1000.0,'unit_price_cents',x.unit_price_cents) order by position) from public.care_quote_items x where x.quote_id=q.id),'[]')) order by q.created_at desc) from public.care_quotes q where q.tenant_id=p_tenant and q.person_id=p_person and q.status not in ('draft','superseded')),'[]'),
   'charges',coalesce((select jsonb_agg(jsonb_build_object('id',id,'appointment_id',appointment_id,'quote_id',quote_id,'amount_cents',amount_cents,'status',status,'paid_at',paid_at) order by created_at desc) from public.care_charges where tenant_id=p_tenant and person_id=p_person),'[]'),
   'guidance',coalesce((select jsonb_agg(jsonb_build_object('id',id,'appointment_id',appointment_id,'guidance',guidance,'created_at',created_at) order by created_at desc) from public.care_notes where tenant_id=p_tenant and person_id=p_person and shared and guidance<>''),'[]'));
 elsif p_resource='overview' then
  return jsonb_build_object('settings',case when care_view then public.care_read(p_actor,p_tenant,'settings') else null end,
   'people',public.care_read(p_actor,p_tenant,'people'),'services',case when care_view then public.care_read(p_actor,p_tenant,'services') else '[]'::jsonb end,
   'appointments',case when care_view or records_view then public.care_read(p_actor,p_tenant,'appointments') else '[]'::jsonb end,
   'quotes',case when care_view then public.care_read(p_actor,p_tenant,'quotes') else '[]'::jsonb end,
   'charges',case when finance_view then public.care_read(p_actor,p_tenant,'charges') else '[]'::jsonb end,
   'stock',case when care_view then public.care_read(p_actor,p_tenant,'stock') else '[]'::jsonb end,
   'legacy',case when care_view then public.care_read(p_actor,p_tenant,'legacy') else '[]'::jsonb end,
   'capabilities',jsonb_build_object('view',care_view,'manage',public.care_can_manage(p_tenant,p_actor,'care'),'records',records_view,'records_manage',public.care_can_manage(p_tenant,p_actor,'care_records'),'finance',finance_view,'finance_manage',public.care_can_manage(p_tenant,p_actor,'finance'),'owner',owner_access));
 elsif p_resource in ('people','person') then
  select coalesce(jsonb_agg(case when care_view or records_view then to_jsonb(p) else jsonb_build_object('id',p.id,'name',p.name) end order by p.name),'[]') into r from public.care_people p where tenant_id=p_tenant and (p_id is null or id=p_id);
  if p_resource='person' then return r->0;end if;return r;
 elsif p_resource='notes' then
  if not records_view then raise exception 'Prontuário requer autorização própria' using errcode='42501';end if;
  insert into public.care_audit(tenant_id,actor_id,action,record_type,record_id) values(p_tenant,p_actor,'notes.read','person',p_id);
  return coalesce((select jsonb_agg(to_jsonb(n) order by created_at desc) from public.care_notes n where tenant_id=p_tenant and (p_id is null or person_id=p_id)),'[]');
 elsif p_resource='charges' then
  if not finance_view then raise exception 'Acesso financeiro necessário' using errcode='42501';end if;
  return coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object('person_name',p.name) order by c.created_at desc) from public.care_charges c join public.care_people p on p.id=c.person_id where c.tenant_id=p_tenant),'[]');
 elsif p_resource='appointments' then
  if not(care_view or records_view) then raise exception 'Acesso à agenda necessário' using errcode='42501';end if;
  return coalesce((select jsonb_agg(to_jsonb(a)||jsonb_build_object('person_name',p.name,'service_name',coalesce(s.name,'Execução de trabalho'),'materials',coalesce((select jsonb_agg(jsonb_build_object('item_id',r.item_id,'quantity_milli',r.quantity_milli)) from public.care_reservations r where r.appointment_id=a.id and r.state='reserved'),'[]')) order by a.starts_at desc) from public.care_appointments a join public.care_people p on p.id=a.person_id left join public.care_services s on s.id=a.service_id where a.tenant_id=p_tenant),'[]');
 end if;
 if not care_view then raise exception 'Acesso à gestão necessário' using errcode='42501';end if;
 case p_resource
 when 'settings' then return (select to_jsonb(s)||jsonb_build_object('blocks',coalesce((select jsonb_agg(to_jsonb(b) order by starts_at) from public.care_blocks b where b.tenant_id=p_tenant),'[]')) from public.care_settings s where s.tenant_id=p_tenant);
 when 'services' then return coalesce((select jsonb_agg(to_jsonb(s)||jsonb_build_object('materials',coalesce((select jsonb_agg(to_jsonb(m)) from public.care_service_materials m where m.service_id=s.id),'[]')) order by s.name) from public.care_services s where s.tenant_id=p_tenant),'[]');
 when 'quotes' then return coalesce((select jsonb_agg(to_jsonb(q)||jsonb_build_object('person_name',p.name,'items',coalesce((select jsonb_agg(jsonb_build_object('name',name,'quantity',quantity_milli/1000.0,'unit_price_cents',unit_price_cents) order by position) from public.care_quote_items where quote_id=q.id),'[]'),'materials',coalesce((select jsonb_agg(to_jsonb(m)) from public.care_quote_materials m where m.quote_id=q.id),'[]')) order by q.created_at desc) from public.care_quotes q join public.care_people p on p.id=q.person_id where q.tenant_id=p_tenant),'[]');
 when 'stock' then return coalesce((select jsonb_agg(to_jsonb(s) order by s.name) from public.almoxarifado a cross join lateral public.care_item_stock(p_tenant,a.id) s where a.tenant_id=p_tenant or a.lider_id=p_tenant),'[]');
 when 'legacy' then return coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'tipo',g.tipo,'titulo',g.titulo,'status',g.status,'data_inicio',g.data_inicio,'data_fim',g.data_fim) order by g.created_at) from public.gestao_registros g where g.tenant_id=p_tenant and g.tipo in ('consulentes','atendimentos') and not exists(select 1 from public.care_legacy_imports l where l.tenant_id=p_tenant and l.legacy_id=g.id)),'[]');
 else raise exception 'Consulta desconhecida' using errcode='22023';end case;
end $$;

create or replace function public.care_otp_issue(p_tenant uuid,p_phone text,p_code_hash text,p_expires timestamptz,p_ip_hash text) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare l public.care_otp_limits;ip public.care_otp_ip_limits;
begin
 if p_tenant is distinct from 'fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid or p_phone !~ '^\+55[0-9]{10,11}$' or p_code_hash !~ '^[0-9a-f]{64}$' or p_ip_hash !~ '^[0-9a-f]{64}$' or p_expires>now()+interval '11 minutes' or p_expires<=now()
 or not exists(select 1 from public.care_settings s join public.perfil_lider h on h.id=s.tenant_id where s.tenant_id=p_tenant and s.enabled and not coalesce(h.is_blocked,false) and h.deleted_at is null) then return false;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_tenant::text||':care-otp-ip:'||p_ip_hash,0));
 perform pg_advisory_xact_lock(hashtextextended(p_tenant::text||':care-otp:'||p_phone,0));
 select * into l from public.care_otp_limits where tenant_id=p_tenant and phone=p_phone;
 select * into ip from public.care_otp_ip_limits where tenant_id=p_tenant and ip_hash=p_ip_hash;
 if l.last_sent_at>now()-interval '1 minute' or l.window_started_at>now()-interval '1 hour' and l.sends>=5 or ip.window_started_at>now()-interval '1 hour' and ip.sends>=20 then return false;end if;
 insert into public.care_otp_limits values(p_tenant,p_phone,now(),1,now()) on conflict(tenant_id,phone) do update set window_started_at=case when care_otp_limits.window_started_at<=now()-interval '1 hour' then now() else care_otp_limits.window_started_at end,sends=case when care_otp_limits.window_started_at<=now()-interval '1 hour' then 1 else care_otp_limits.sends+1 end,last_sent_at=now();
 insert into public.care_otp_ip_limits values(p_tenant,p_ip_hash,now(),1) on conflict(tenant_id,ip_hash) do update set window_started_at=case when care_otp_ip_limits.window_started_at<=now()-interval '1 hour' then now() else care_otp_ip_limits.window_started_at end,sends=case when care_otp_ip_limits.window_started_at<=now()-interval '1 hour' then 1 else care_otp_ip_limits.sends+1 end;
 insert into public.care_otp values(p_tenant,p_phone,p_code_hash,p_expires,0,now()) on conflict(tenant_id,phone) do update set code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0,created_at=now();
 return true;
end $$;
create or replace function public.care_otp_consume(p_tenant uuid,p_phone text,p_code_hash text,p_name text default null) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare challenge public.care_otp;pid uuid;
begin
 if p_tenant is distinct from 'fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid or not exists(select 1 from public.care_settings s join public.perfil_lider h on h.id=s.tenant_id where s.tenant_id=p_tenant and s.enabled and not coalesce(h.is_blocked,false) and h.deleted_at is null) then return null;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_tenant::text||':care-domain',0));
 perform pg_advisory_xact_lock(hashtextextended(p_tenant::text||':care-otp:'||p_phone,0));
 select * into challenge from public.care_otp where tenant_id=p_tenant and phone=p_phone for update;
 if not found or challenge.expires_at<=now() or challenge.attempts>=5 then return null;end if;
 update public.care_otp set attempts=attempts+1 where tenant_id=p_tenant and phone=p_phone;
 -- Return failures, rather than raising, so failed-attempt counters commit.
 if challenge.code_hash is distinct from p_code_hash then return null;end if;
 select x.person_id into pid from public.care_identities x join public.care_people p on p.id=x.person_id and p.tenant_id=x.tenant_id where x.tenant_id=p_tenant and x.phone=p_phone and x.active and p.active;
 if pid is null then
  -- Existing/shared numbers need an explicit link made by the owner. Never merge by name or phone.
  if exists(select 1 from public.care_people where tenant_id=p_tenant and regexp_replace(phone,'[^0-9]','','g') in (substring(p_phone from 2),substring(p_phone from 4))) or length(btrim(coalesce(p_name,''))) not between 2 and 160 then return null;end if;
  insert into public.care_people(tenant_id,name,phone,source) values(p_tenant,btrim(p_name),p_phone,'Portal do consulente') returning id into pid;
  insert into public.care_identities(tenant_id,phone,person_id) values(p_tenant,p_phone,pid);
 end if;
 delete from public.care_otp where tenant_id=p_tenant and phone=p_phone;
 return pid;
end $$;

insert into public.care_settings(tenant_id) values('fad75b91-d2eb-4805-b5a3-c19e8a073bed');
-- Only the API service role can read/write these private tables or call care RPCs.
do $$ declare f record;t record;begin
 for f in select oid::regprocedure signature from pg_proc where pronamespace='public'::regnamespace and proname like 'care_%' loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
  execute format('grant execute on function %s to service_role',f.signature);
 end loop;
 for t in select tablename from pg_tables where schemaname='public' and tablename like 'care_%' loop
  execute format('grant all on public.%I to service_role',t.tablename);
 end loop;
end $$;
grant usage,select on sequence public.care_audit_id_seq to service_role;
notify pgrst,'reload schema';
commit;
