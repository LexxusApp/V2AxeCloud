-- Registration OTPs are isolated from password recovery and consulente access.
-- Only service_role can issue, verify or consume them. No plaintext OTP/token.
create table if not exists public.registration_phone_challenges (
  id uuid primary key,
  phone text not null check (phone ~ '^55[1-9][0-9]9[0-9]{8}$'),
  channel text not null check (channel in ('whatsapp','sms')),
  ip_hash text not null check (ip_hash ~ '^[a-f0-9]{64}$'),
  code_hash text check (code_hash ~ '^[a-f0-9]{64}$'),
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  sent_at timestamptz,
  proof_hash text unique,
  proof_expires_at timestamptz,
  consumed_at timestamptz
);
create index if not exists registration_phone_recent on public.registration_phone_challenges(phone,created_at desc);
create index if not exists registration_phone_ip_recent on public.registration_phone_challenges(ip_hash,created_at desc);
alter table public.registration_phone_challenges enable row level security;
revoke all on public.registration_phone_challenges from public,anon,authenticated;
grant select,insert,update,delete on public.registration_phone_challenges to service_role;

create or replace function public.registration_phone_issue(p_id uuid,p_phone text,p_channel text,p_code_hash text,p_ip_hash text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare last_time timestamptz; wait_seconds integer;
begin
  if p_phone !~ '^55[1-9][0-9]9[0-9]{8}$' or p_channel not in ('whatsapp','sms') or p_code_hash !~ '^[a-f0-9]{64}$' or p_ip_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid registration challenge';
  end if;
  -- Shared across workers and both channels. Locks always use IP then phone.
  perform pg_advisory_xact_lock(hashtextextended('registration-ip:'||p_ip_hash,0));
  perform pg_advisory_xact_lock(hashtextextended('registration-phone:'||p_phone,0));
  delete from registration_phone_challenges where created_at < now()-interval '2 days';
  select max(created_at) into last_time from registration_phone_challenges where phone=p_phone;
  if last_time > now()-interval '60 seconds' then
    wait_seconds:=greatest(1,ceil(extract(epoch from last_time+interval '60 seconds'-now()))::integer);
    return jsonb_build_object('ok',false,'retryAfter',wait_seconds);
  end if;
  if (select count(*) from registration_phone_challenges where phone=p_phone and created_at>now()-interval '1 hour')>=5
    or (select count(*) from registration_phone_challenges where ip_hash=p_ip_hash and created_at>now()-interval '1 hour')>=10 then
    return jsonb_build_object('ok',false,'retryAfter',3600);
  end if;
  update registration_phone_challenges set expires_at=now(),proof_hash=null,proof_expires_at=null where phone=p_phone and consumed_at is null;
  insert into registration_phone_challenges(id,phone,channel,ip_hash,code_hash,expires_at)
    values(p_id,p_phone,p_channel,p_ip_hash,p_code_hash,now()+interval '10 minutes');
  return jsonb_build_object('ok',true,'expiresAt',now()+interval '10 minutes');
end $$;

create or replace function public.registration_phone_verify(p_id uuid,p_code_hash text,p_proof_hash text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare item registration_phone_challenges%rowtype;
begin
  if p_code_hash !~ '^[a-f0-9]{64}$' or p_proof_hash !~ '^[a-f0-9]{64}$' then return jsonb_build_object('ok',false); end if;
  select * into item from registration_phone_challenges where id=p_id for update;
  if not found or item.sent_at is null or item.consumed_at is not null or item.expires_at<=now() or item.attempts>=5 or item.proof_hash is not null then
    return jsonb_build_object('ok',false);
  end if;
  update registration_phone_challenges set attempts=attempts+1 where id=p_id;
  if item.code_hash is distinct from p_code_hash then return jsonb_build_object('ok',false); end if;
  update registration_phone_challenges set proof_hash=p_proof_hash,proof_expires_at=now()+interval '10 minutes',code_hash=null where id=p_id;
  return jsonb_build_object('ok',true,'expiresAt',now()+interval '10 minutes');
end $$;

create or replace function public.registration_phone_consume(p_phone text,p_proof_hash text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare consumed uuid;
begin
  update registration_phone_challenges set consumed_at=now()
    where phone=p_phone and proof_hash=p_proof_hash and proof_expires_at>now() and consumed_at is null
    returning id into consumed;
  return consumed is not null;
end $$;
revoke all on function public.registration_phone_issue(uuid,text,text,text,text) from public,anon,authenticated;
revoke all on function public.registration_phone_verify(uuid,text,text) from public,anon,authenticated;
revoke all on function public.registration_phone_consume(text,text) from public,anon,authenticated;
grant execute on function public.registration_phone_issue(uuid,text,text,text,text) to service_role;
grant execute on function public.registration_phone_verify(uuid,text,text) to service_role;
grant execute on function public.registration_phone_consume(text,text) to service_role;
