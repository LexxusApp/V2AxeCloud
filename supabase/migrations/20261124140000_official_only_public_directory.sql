begin;
set local lock_timeout='5s';
create or replace function public.directory_official_media_guard() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if exists(select 1 from public.directory_removed_profiles where slug=new.slug) then
  if tg_op='INSERT' then raise exception 'Perfil removido do diretório' using errcode='23514';end if;
  new.publicacao_status:='rascunho';
 end if;
 if new.claimed_by_tenant_id is null then
  new.publicacao_status:='rascunho';new.foto_url:=null;new.owner_photo_url:=null;new.cover_photo_url:=null;new.gallery_photo_urls:='[]'::jsonb;
 end if;
 return new;
end$$;
update public.terreiros_diretorio set publicacao_status='rascunho' where claimed_by_tenant_id is null and publicacao_status is distinct from 'rascunho';
select count(*) filter(where claimed_by_tenant_id is not null) official_linked, count(*) filter(where claimed_by_tenant_id is null and publicacao_status='publicado') unofficial_public from public.terreiros_diretorio;
commit;
