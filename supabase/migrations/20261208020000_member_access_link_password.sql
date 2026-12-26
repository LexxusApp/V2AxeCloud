begin;
-- Only the server may complete a password reset after verifying a one-use Auth link.
create or replace function public.member_access_link_set_password(p_user_id uuid,p_password_hash text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare member_row filhos_de_santo%rowtype; house_row perfil_lider%rowtype;
begin
 if p_password_hash is null or p_password_hash !~ '^[a-f0-9]{32}:[a-f0-9]{128}$' then
  raise exception 'Invalid password hash' using errcode='22023';
 end if;
 begin
  select * into strict member_row from filhos_de_santo where user_id=p_user_id for update;
 exception when no_data_found or too_many_rows then
  raise exception 'Member access unavailable' using errcode='42501';
 end;
 if lower(trim(coalesce(member_row.status,''))) in ('inativo','desligado','falecido','cancelado') then
  raise exception 'Member access unavailable' using errcode='42501';
 end if;
 if exists(select 1 from perfil_lider where id=p_user_id and
   (coalesce(is_admin_global,false) or (coalesce(nome_terreiro,'')<>'' and nome_terreiro<>'Meu Terreiro'))) then
  raise exception 'Member access unavailable' using errcode='42501';
 end if;
 select * into house_row from perfil_lider where id=coalesce(member_row.tenant_id,member_row.lider_id);
 if not found or coalesce(house_row.is_blocked,false) or house_row.deleted_at is not null then
  raise exception 'Member access unavailable' using errcode='42501';
 end if;
 insert into member_access_passwords(filho_id,password_hash,legacy_login_disabled,updated_at)
 values(member_row.id,p_password_hash,true,now())
 on conflict(filho_id) do update set password_hash=excluded.password_hash,
  legacy_login_disabled=true,updated_at=excluded.updated_at;
 return jsonb_build_object('memberId',member_row.id,'name',member_row.nome,
   'tenantId',coalesce(member_row.tenant_id,member_row.lider_id));
end $$;
revoke all on function public.member_access_link_set_password(uuid,text) from public,anon,authenticated;
grant execute on function public.member_access_link_set_password(uuid,text) to service_role;
notify pgrst,'reload schema';
commit;
