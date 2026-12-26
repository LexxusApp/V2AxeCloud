begin;
create table if not exists public.gallery_media_reactions (
 media_id uuid not null references public.gallery_media(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 primary key(media_id,user_id)
);
alter table public.gallery_media_reactions enable row level security;
revoke all on public.gallery_media_reactions from anon,authenticated;
grant all on public.gallery_media_reactions to service_role;
create or replace function public.toggle_gallery_reaction(p_media uuid,p_tenant uuid,p_user uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare liked boolean; result public.gallery_media;
begin
 select * into result from public.gallery_media where id=p_media and tenant_id=p_tenant for update;
 if not found then raise exception 'Lembrança não encontrada' using errcode='P0002';end if;
 delete from public.gallery_media_reactions where media_id=p_media and user_id=p_user;
 liked:=not found;
 if liked then insert into public.gallery_media_reactions(media_id,user_id) values(p_media,p_user);end if;
 update public.gallery_media set likes_count=greatest(0,coalesce(likes_count,0)+case when liked then 1 else -1 end)
 where id=p_media returning * into result;
 return to_jsonb(result)||jsonb_build_object('user_has_liked',liked);
end $$;
revoke all on function public.toggle_gallery_reaction(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.toggle_gallery_reaction(uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
