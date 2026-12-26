begin;
-- Recovery is independent of registration and access-link tokens. Only the API sees these rows.
create table if not exists public.member_password_recovery (
 id uuid primary key, member_id uuid not null references public.filhos_de_santo(id) on delete cascade,
 phone text not null, code_hash text not null check(code_hash ~ '^[a-f0-9]{64}$'),
 ip_hash text not null check(ip_hash ~ '^[a-f0-9]{64}$'), binding jsonb not null,
 created_at timestamptz not null default now(), expires_at timestamptz not null default now()+interval '10 minutes',
 sent_at timestamptz, consumed_at timestamptz, attempts integer not null default 0
);
create index if not exists member_password_recovery_phone on public.member_password_recovery(phone,created_at desc);
create index if not exists member_password_recovery_ip on public.member_password_recovery(ip_hash,created_at desc);
alter table public.member_password_recovery enable row level security;
revoke all on public.member_password_recovery from public,anon,authenticated;
grant select,insert,update,delete on public.member_password_recovery to service_role;

create or replace function public.member_password_recovery_binding(p public.filhos_de_santo) returns jsonb
language sql immutable set search_path=public,pg_temp as $$
 select jsonb_build_array(p.user_id,p.tenant_id,p.lider_id,p.whatsapp_phone,to_jsonb(p)->>'telefone')
$$;

create or replace function public.member_password_recovery_issue(p_id uuid,p_member uuid,p_phone text,p_code_hash text,p_ip_hash text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare m filhos_de_santo%rowtype; last_time timestamptz;
begin
 if p_phone is null or p_phone !~ '^[1-9][0-9]{6,14}$' or p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$'
 or p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then return jsonb_build_object('ok',false); end if;
 perform pg_advisory_xact_lock(hashtextextended('member-recovery-ip:'||p_ip_hash,0));
 perform pg_advisory_xact_lock(hashtextextended('member-recovery-phone:'||p_phone,0));
 select f.* into m from filhos_de_santo f join perfil_lider h on h.id=coalesce(f.tenant_id,f.lider_id)
 where f.id=p_member and lower(trim(coalesce(f.status,''))) not in ('inativo','desligado','falecido','cancelado')
 and not coalesce(h.is_blocked,false) and h.deleted_at is null
 and (member_registration_phone_identity(f.whatsapp_phone)=p_phone or member_registration_phone_identity(to_jsonb(f)->>'telefone')=p_phone)
 for share of f,h;
 if not found then return jsonb_build_object('ok',false); end if;
 delete from member_password_recovery where created_at<now()-interval '2 days';
 select max(created_at) into last_time from member_password_recovery where phone=p_phone;
 -- A failed WhatsApp delivery may be retried immediately by SMS; successful sends have a cooldown.
 if exists(select 1 from member_password_recovery where phone=p_phone and sent_at is not null and created_at>now()-interval '60 seconds')
 then return jsonb_build_object('ok',false,'code','rate_limit','retryAfter',60); end if;
 if (select count(*) from member_password_recovery where phone=p_phone and created_at>now()-interval '1 hour')>=5
 or (select count(*) from member_password_recovery where ip_hash=p_ip_hash and created_at>now()-interval '1 hour')>=30
 then return jsonb_build_object('ok',false,'code','rate_limit','retryAfter',3600); end if;
 -- Avoid concurrent provider calls while an earlier delivery is still in progress.
 if exists(select 1 from member_password_recovery where phone=p_phone and consumed_at is null and expires_at>now() and created_at>now()-interval '60 seconds')
 then return jsonb_build_object('ok',false,'code','rate_limit','retryAfter',60); end if;
 update member_password_recovery set expires_at=now() where phone=p_phone and consumed_at is null;
 insert into member_password_recovery(id,member_id,phone,code_hash,ip_hash,binding)
 values(p_id,m.id,p_phone,p_code_hash,p_ip_hash,member_password_recovery_binding(m));
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.member_password_recovery_complete(p_id uuid,p_code_hash text,p_password_hash text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare c member_password_recovery%rowtype; m filhos_de_santo%rowtype;
begin
 if p_password_hash is null or p_password_hash !~ '^[a-f0-9]{32}:[a-f0-9]{128}$'
 or p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$' then return jsonb_build_object('ok',false); end if;
 select * into c from member_password_recovery where id=p_id;
 if not found then return jsonb_build_object('ok',false); end if;
 perform pg_advisory_xact_lock(hashtextextended('member-recovery-phone:'||c.phone,0));
 select * into c from member_password_recovery where id=p_id for update;
 if not found or c.sent_at is null or c.consumed_at is not null or c.expires_at<=now() or c.attempts>=5
 then return jsonb_build_object('ok',false); end if;
 update member_password_recovery set attempts=attempts+1 where id=p_id;
 if c.code_hash is distinct from p_code_hash then return jsonb_build_object('ok',false); end if;
 select f.* into m from filhos_de_santo f join perfil_lider h on h.id=coalesce(f.tenant_id,f.lider_id)
 where f.id=c.member_id and lower(trim(coalesce(f.status,''))) not in ('inativo','desligado','falecido','cancelado')
 and not coalesce(h.is_blocked,false) and h.deleted_at is null for update of f;
 if not found or member_password_recovery_binding(m) is distinct from c.binding then return jsonb_build_object('ok',false); end if;
 insert into member_access_passwords(filho_id,password_hash,legacy_login_disabled,updated_at)
 values(m.id,p_password_hash,true,now()) on conflict(filho_id) do update
 set password_hash=excluded.password_hash,legacy_login_disabled=true,updated_at=excluded.updated_at;
 update member_password_recovery set consumed_at=now() where id=p_id;
 return jsonb_build_object('ok',true,'memberId',m.id,'tenantId',coalesce(m.tenant_id,m.lider_id),'userId',m.user_id);
end $$;
revoke all on function public.member_password_recovery_binding(public.filhos_de_santo) from public,anon,authenticated;
revoke all on function public.member_password_recovery_issue(uuid,uuid,text,text,text) from public,anon,authenticated;
revoke all on function public.member_password_recovery_complete(uuid,text,text) from public,anon,authenticated;
grant execute on function public.member_password_recovery_binding(public.filhos_de_santo) to service_role;
grant execute on function public.member_password_recovery_issue(uuid,uuid,text,text,text) to service_role;
grant execute on function public.member_password_recovery_complete(uuid,text,text) to service_role;
notify pgrst,'reload schema';
commit;
