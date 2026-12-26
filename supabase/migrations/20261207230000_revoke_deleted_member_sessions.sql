begin;
set local lock_timeout='5s';
create or replace function public.revoke_deleted_member_sessions()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if old.user_id is null or exists(select 1 from public.filhos_de_santo where user_id=old.user_id) then return old; end if;
 if not exists(select 1 from auth.users where id=old.user_id and email like '%@axecloud.internal') and exists(select 1 from public.perfil_lider where id=old.user_id and coalesce(nome_terreiro,'') not in ('','Meu Terreiro')) then return old; end if;
 if not exists(select 1 from auth.users where id=old.user_id and (email like '%@axecloud.internal' or raw_user_meta_data->>'role'='filho')) then return old; end if;
 delete from auth.refresh_tokens where user_id=old.user_id::text;
 delete from auth.sessions where user_id=old.user_id;
 return old;
end $$;
revoke all on function public.revoke_deleted_member_sessions() from public,anon,authenticated;
drop trigger if exists member_revoke_sessions on public.filhos_de_santo;
create trigger member_revoke_sessions after delete on public.filhos_de_santo
 for each row execute function public.revoke_deleted_member_sessions();

-- Revoke only orphaned member identities from deletions that already happened.
with removed as (
 select u.id from auth.users u where (u.email like '%@axecloud.internal' or u.raw_user_meta_data->>'role'='filho')
 and not exists(select 1 from public.filhos_de_santo f where f.user_id=u.id)
 and (u.email like '%@axecloud.internal' or not exists(select 1 from public.perfil_lider p where p.id=u.id and coalesce(p.nome_terreiro,'') not in ('','Meu Terreiro')))
) delete from auth.refresh_tokens where user_id in(select id::text from removed);
with removed as (
 select u.id from auth.users u where (u.email like '%@axecloud.internal' or u.raw_user_meta_data->>'role'='filho')
 and not exists(select 1 from public.filhos_de_santo f where f.user_id=u.id)
 and (u.email like '%@axecloud.internal' or not exists(select 1 from public.perfil_lider p where p.id=u.id and coalesce(p.nome_terreiro,'') not in ('','Meu Terreiro')))
) delete from auth.sessions where user_id in(select id from removed);
notify pgrst,'reload schema';
commit;
