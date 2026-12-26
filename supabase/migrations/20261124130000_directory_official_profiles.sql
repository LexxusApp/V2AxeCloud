begin;
set local lock_timeout='5s';
create table if not exists public.directory_removed_profiles(slug text primary key, reason text not null, canonical_slug text, removed_at timestamptz not null default now());
alter table public.directory_removed_profiles enable row level security;
revoke all on public.directory_removed_profiles from public,anon,authenticated;
create temporary table duplicate_plan on commit drop as
with ranked as(select d.id,d.slug,d.claimed_by_tenant_id,first_value(d.id) over w keep_id,first_value(d.slug) over w keep_slug,row_number() over w n from public.terreiros_diretorio d left join public.perfil_lider p on p.id=d.claimed_by_tenant_id where d.claimed_by_tenant_id is not null window w as(partition by d.claimed_by_tenant_id order by (d.slug=p.public_slug) desc nulls last,d.verified_at desc nulls last,d.updated_at desc nulls last,d.id)) select * from ranked where n>1;
insert into public.directory_removed_profiles(slug,reason,canonical_slug) select slug,'duplicate_directory_profile',keep_slug from duplicate_plan on conflict(slug) do nothing;
insert into public.directory_removed_profiles(slug,reason) values('ile-axe-omo-oxum','owner_removal_request'),('templo-escola-de-umbanda-arco-iris-de-aruanda','owner_removal_request') on conflict(slug) do nothing;
update public.terreiro_publicacoes p set terreiro_id=d.keep_id from duplicate_plan d where p.terreiro_id=d.id;
update public.terreiro_servicos p set terreiro_id=d.keep_id from duplicate_plan d where p.terreiro_id=d.id;
alter table public.terreiros_diretorio disable trigger piloto_radar_legado;
update public.terreiros_diretorio d set claimed_by_tenant_id=null, publicacao_status='rascunho' from duplicate_plan p where d.id=p.id;
delete from public.terreiros_diretorio where slug in('ile-axe-omo-oxum','templo-escola-de-umbanda-arco-iris-de-aruanda') and claimed_by_tenant_id is null;
update public.terreiros_diretorio set foto_url=null,owner_photo_url=null,cover_photo_url=null,gallery_photo_urls='[]'::jsonb where claimed_by_tenant_id is null and (foto_url is not null or owner_photo_url is not null or cover_photo_url is not null or coalesce(gallery_photo_urls,'[]')<>'[]');
alter table public.terreiros_diretorio enable trigger piloto_radar_legado;
create unique index if not exists directory_one_profile_per_tenant on public.terreiros_diretorio(claimed_by_tenant_id) where claimed_by_tenant_id is not null;
create or replace function public.directory_official_media_guard() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if exists(select 1 from public.directory_removed_profiles where slug=new.slug) then
  if tg_op='INSERT' then raise exception 'Perfil removido do diretório' using errcode='23514';end if;
  new.publicacao_status:='rascunho';
 end if;
 if new.claimed_by_tenant_id is null then new.foto_url:=null;new.owner_photo_url:=null;new.cover_photo_url:=null;new.gallery_photo_urls:='[]'::jsonb;end if;
 return new;
end$$;
drop trigger if exists directory_official_media_guard on public.terreiros_diretorio;
create trigger directory_official_media_guard before insert or update on public.terreiros_diretorio for each row execute function public.directory_official_media_guard();
select count(*) as consolidated_duplicates from duplicate_plan;
commit;
