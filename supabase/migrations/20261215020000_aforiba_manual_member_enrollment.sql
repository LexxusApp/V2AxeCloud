begin;
create table if not exists public.member_manual_enrollments (
 request_id uuid primary key,
 tenant_id uuid not null references public.perfil_lider(id),
 actor_id uuid not null,
 member_id uuid references public.filhos_de_santo(id) on delete set null,
 input jsonb not null,
 delivery_status text not null default 'pending' check(delivery_status in ('pending','sent','failed')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.member_manual_enrollments enable row level security;
revoke all on public.member_manual_enrollments from public,anon,authenticated;
grant select,insert,update on public.member_manual_enrollments to service_role;

create or replace function public.member_manual_enroll(p_actor uuid,p_tenant uuid,p_request uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare allowed constant uuid := '2df1daaf-14fe-4226-8fe1-f5f561221183';
 house perfil_lider%rowtype; previous member_manual_enrollments%rowtype;
 member_id uuid := gen_random_uuid(); phone text; entry_date date;
begin
 if p_tenant is distinct from allowed or p_actor is distinct from allowed then
  raise exception 'Manual enrollment unavailable' using errcode='42501';
 end if;
 select * into house from perfil_lider where id=allowed and tenant_id=allowed
 and not coalesce(is_blocked,false) and deleted_at is null for share;
 if not found then raise exception 'Manual enrollment unavailable' using errcode='42501'; end if;
 if p_request is null or p_input is null or jsonb_typeof(p_input)<>'object' then
  raise exception 'Invalid enrollment' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_object_keys(p_input) k where k not in
 ('nome','email','whatsapp_phone','data_entrada','cargo','mensalidade_isento','display_birthday','receive_birthday_greetings'))
 or not (p_input ?& array['nome','email','whatsapp_phone','data_entrada','cargo','mensalidade_isento','display_birthday','receive_birthday_greetings'])
 or jsonb_typeof(p_input->'nome')<>'string' or length(trim(p_input->>'nome')) not between 3 and 120
 or jsonb_typeof(p_input->'cargo')<>'string' or length(trim(p_input->>'cargo')) not between 1 and 60
 or jsonb_typeof(p_input->'email')<>'string' or length(p_input->>'email')>254
 or ((p_input->>'email')<>'' and (p_input->>'email') !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')
 or jsonb_typeof(p_input->'whatsapp_phone')<>'string'
 or jsonb_typeof(p_input->'data_entrada')<>'string' or (p_input->>'data_entrada') !~ '^\d{4}-\d{2}-\d{2}$'
 or jsonb_typeof(p_input->'mensalidade_isento')<>'boolean'
 or jsonb_typeof(p_input->'display_birthday')<>'boolean'
 or jsonb_typeof(p_input->'receive_birthday_greetings')<>'boolean' then
  raise exception 'Invalid enrollment fields' using errcode='22023';
 end if;
 phone := member_registration_phone_identity(p_input->>'whatsapp_phone');
 if phone is null or phone !~ '^[1-9][0-9]{6,14}$' then raise exception 'Invalid phone' using errcode='22023'; end if;
 begin entry_date := (p_input->>'data_entrada')::date;
 exception when others then raise exception 'Invalid date' using errcode='22023'; end;
 perform pg_advisory_xact_lock(hashtextextended('member-manual-request:'||p_request::text,0));
 select * into previous from member_manual_enrollments where request_id=p_request;
 if found then
  if previous.tenant_id<>p_tenant or previous.actor_id<>p_actor or previous.input<>p_input or previous.member_id is null then
   raise exception 'Enrollment request cannot be reused' using errcode='22023';
  end if;
  return jsonb_build_object('memberId',previous.member_id,'created',false,'deliveryStatus',previous.delivery_status);
 end if;
 -- Same phone lock as verified self-registration: neither path can duplicate the other.
 perform pg_advisory_xact_lock(hashtextextended('member-register-phone:'||phone,0));
 if exists(select 1 from filhos_de_santo f where (f.tenant_id=p_tenant or f.lider_id=p_tenant)
 and (member_registration_phone_identity(f.whatsapp_phone)=phone
 or member_registration_phone_identity(to_jsonb(f)->>'telefone')=phone
 or (p_input->>'email'<>'' and lower(trim(f.email))=lower(trim(p_input->>'email'))))) then
  raise exception 'Member already registered' using errcode='23505';
 end if;
 -- Serializes email collisions across different phones, including two manual requests.
 if p_input->>'email'<>'' then
  perform pg_advisory_xact_lock(hashtextextended('member-manual-email:'||p_tenant::text||':'||lower(trim(p_input->>'email')),0));
  if exists(select 1 from filhos_de_santo f where (f.tenant_id=p_tenant or f.lider_id=p_tenant)
   and lower(trim(f.email))=lower(trim(p_input->>'email'))) then
   raise exception 'Member already registered' using errcode='23505';
  end if;
 end if;
 insert into filhos_de_santo(id,tenant_id,lider_id,nome,email,whatsapp_phone,data_entrada,cargo,status,orixa_frente,
 mensalidade_isento,display_birthday,receive_birthday_greetings)
 values(member_id,p_tenant,p_tenant,trim(p_input->>'nome'),nullif(lower(trim(p_input->>'email')),''),'+'||phone,
 entry_date,trim(p_input->>'cargo'),'Ativo','',(p_input->>'mensalidade_isento')::boolean,
 (p_input->>'display_birthday')::boolean,(p_input->>'receive_birthday_greetings')::boolean);
 insert into member_manual_enrollments(request_id,tenant_id,actor_id,member_id,input)
 values(p_request,p_tenant,p_actor,member_id,p_input);
 insert into access_logs(event_type,user_id,tenant_id,target_type,target_id,description,metadata)
 values('member.manual_enrolled',p_actor,p_tenant,'filho',member_id::text,'Membro cadastrado manualmente pela zeladoria.',
 jsonb_build_object('source','manual_enrollment','requestId',p_request));
 return jsonb_build_object('memberId',member_id,'created',true,'deliveryStatus','pending');
end $$;
revoke all on function public.member_manual_enroll(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.member_manual_enroll(uuid,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
