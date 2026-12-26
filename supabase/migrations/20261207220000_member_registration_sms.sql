begin;
-- Backfill only the actual historic channel; existing WhatsApp challenges keep working.
alter table public.member_registration_challenges add column if not exists channel text not null default 'whatsapp' check(channel in ('whatsapp','sms'));
alter table public.member_registration_challenges add column if not exists provider_request_id text;
alter table public.member_registration_verifications add column if not exists channel text not null default 'whatsapp' check(channel in ('whatsapp','sms'));
-- Replace the five-argument function with a backwards-compatible default argument.
drop function if exists public.member_registration_issue(uuid,text,text,text,text);
create or replace function public.member_registration_issue(p_id uuid,p_token text,p_phone text,p_code_hash text,p_ip_hash text,p_channel text default 'whatsapp')
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare invitation member_registration_links%rowtype; last_time timestamptz;
begin
 if p_channel is null or p_channel not in ('whatsapp','sms') or (p_channel='sms' and p_phone !~ '^55[1-9]{2}9[0-9]{8}$') or p_phone is null or p_phone !~ '^[1-9][0-9]{6,14}$' or p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$' or p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then return jsonb_build_object('ok',false,'code','invalid'); end if;
 select l.* into invitation from member_registration_links l join perfil_lider p on p.id=l.tenant_id
 where l.token=p_token and l.enabled and coalesce(p.tenant_id,p.id)=p.id
 and not coalesce(p.is_blocked,false) and p.deleted_at is null for share of l,p;
 if not found then return jsonb_build_object('ok',false,'code','unavailable'); end if;
 perform pg_advisory_xact_lock(hashtextextended('member-register-ip:'||p_ip_hash,0));
 perform pg_advisory_xact_lock(hashtextextended('member-register-phone:'||p_phone,0));
 delete from member_registration_challenges where created_at<now()-interval '2 days';
 select max(created_at) into last_time from member_registration_challenges where phone=p_phone;
 if last_time>now()-interval '60 seconds' then return jsonb_build_object('ok',false,'code','rate_limit','retryAfter',greatest(1,ceil(extract(epoch from last_time+interval '60 seconds'-now()))::int)); end if;
 if (select count(*) from member_registration_challenges where phone=p_phone and created_at>now()-interval '1 hour')>=5
 or (select count(*) from member_registration_challenges where ip_hash=p_ip_hash and created_at>now()-interval '1 hour')>=100 then return jsonb_build_object('ok',false,'code','rate_limit','retryAfter',3600); end if;
 update member_registration_challenges set expires_at=now() where phone=p_phone and consumed_at is null;
 insert into member_registration_challenges(id,link_id,phone,code_hash,ip_hash,channel) values(p_id,invitation.id,p_phone,p_code_hash,p_ip_hash,p_channel);
 return jsonb_build_object('ok',true,'expiresAt',now()+interval '10 minutes');
end $$;

create or replace function public.member_registration_complete(p_token text,p_challenge uuid,p_code_hash text,p_name text,p_password_hash text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare invitation member_registration_links%rowtype; challenge member_registration_challenges%rowtype; new_id uuid;
begin
 if p_name is null or length(trim(p_name)) not between 3 and 120 or p_password_hash is null or p_password_hash !~ '^[a-f0-9]{32}:[a-f0-9]{128}$' or p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$' then return jsonb_build_object('ok',false,'code','invalid'); end if;
 select l.* into invitation from member_registration_links l join perfil_lider p on p.id=l.tenant_id
 where l.token=p_token and l.enabled and coalesce(p.tenant_id,p.id)=p.id
 and not coalesce(p.is_blocked,false) and p.deleted_at is null for share of l,p;
 if not found then return jsonb_build_object('ok',false,'code','unavailable'); end if;
 -- Lock order agrees with issue: phone before challenge. Concurrent completions cannot duplicate a member.
 select * into challenge from member_registration_challenges where id=p_challenge and link_id=invitation.id;
 if not found then return jsonb_build_object('ok',false,'code','invalid_code'); end if;
 perform pg_advisory_xact_lock(hashtextextended('member-register-phone:'||challenge.phone,0));
 select * into challenge from member_registration_challenges where id=p_challenge and link_id=invitation.id for update;
 if not found or challenge.sent_at is null or challenge.consumed_at is not null or challenge.expires_at<=now() or challenge.attempts>=5 then return jsonb_build_object('ok',false,'code','invalid_code'); end if;
 update member_registration_challenges set attempts=attempts+1 where id=p_challenge;
 if challenge.code_hash is distinct from p_code_hash then return jsonb_build_object('ok',false,'code','invalid_code'); end if;
 if exists(select 1 from filhos_de_santo f where (f.tenant_id=invitation.tenant_id or f.lider_id=invitation.tenant_id)
 and (member_registration_phone_identity(f.whatsapp_phone)=challenge.phone or member_registration_phone_identity(to_jsonb(f)->>'telefone')=challenge.phone)) then
   return jsonb_build_object('ok',false,'code','already_registered');
 end if;
 new_id:=gen_random_uuid();
 insert into filhos_de_santo(id,tenant_id,lider_id,nome,whatsapp_phone,status,cargo,orixa_frente,data_entrada)
 values(new_id,invitation.tenant_id,invitation.tenant_id,trim(p_name),'+'||challenge.phone,'Ativo','','',(now() at time zone 'America/Sao_Paulo')::date);
 insert into member_access_passwords(filho_id,password_hash,legacy_login_disabled) values(new_id,p_password_hash,true);
 insert into member_registration_verifications(member_id,phone,channel) values(new_id,challenge.phone,challenge.channel);
 -- One durable bell notice, committed atomically with the verified member.
 insert into notificacoes(id,tenant_id,tipo,mensagem,lida)
 values(new_id,invitation.tenant_id,'membro_autocadastro',trim(p_name)||' concluiu o autocadastro e já está vinculado à sua casa.',false);
 update member_registration_challenges set consumed_at=now(),member_id=new_id where id=p_challenge;
 return jsonb_build_object('ok',true,'memberId',new_id,'tenantId',invitation.tenant_id);
end $$;
revoke all on function public.member_registration_issue(uuid,text,text,text,text,text) from public,anon,authenticated;
revoke all on function public.member_registration_complete(text,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.member_registration_issue(uuid,text,text,text,text,text) to service_role;
grant execute on function public.member_registration_complete(text,uuid,text,text,text) to service_role;
notify pgrst, 'reload schema';
commit;
