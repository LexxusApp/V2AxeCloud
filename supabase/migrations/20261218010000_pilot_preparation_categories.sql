begin;
set local lock_timeout='4s';
create table public.piloto_preparo_categorias (
 tenant_id uuid not null,
 registro_id uuid not null,
 conteudo jsonb not null check(jsonb_typeof(conteudo)='array' and octet_length(conteudo::text)<=65536),
 versao uuid not null default gen_random_uuid(),
 primary key(tenant_id,registro_id)
);
alter table public.piloto_preparo_categorias enable row level security;
revoke all on public.piloto_preparo_categorias from public,anon,authenticated;
grant select,insert,update(conteudo,versao) on public.piloto_preparo_categorias to authenticated;
create policy titular_piloto on public.piloto_preparo_categorias for all to authenticated using(
 tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid and registro_id=tenant_id and tenant_id=(select auth.uid())
 and (select axecloud_private.auth_modules_are_available()) and public.piloto_zelador_ativo(tenant_id)
);
notify pgrst,'reload schema';
commit;
