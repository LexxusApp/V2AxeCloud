-- Preparo pertence ao compromisso. Fundamentos pertencem ao filho e nunca são
-- carregados com a lista de compras. Nenhum dado é copiado para a agenda.
begin;
set local lock_timeout='4s';
create table public.obrigacao_preparo (
  tenant_id uuid not null,
  registro_id uuid not null references public.calendario_axe(id) on delete cascade,
  conteudo jsonb not null check (jsonb_typeof(conteudo)='array' and octet_length(conteudo::text)<=262144),
  versao uuid not null default gen_random_uuid(),
  primary key (tenant_id, registro_id)
);
create table public.filho_ficha_reservada (
  tenant_id uuid not null,
  registro_id uuid not null references public.filhos_de_santo(id) on delete cascade,
  conteudo jsonb not null check (jsonb_typeof(conteudo)='array' and octet_length(conteudo::text)<=131072),
  versao uuid not null default gen_random_uuid(),
  primary key (tenant_id, registro_id)
);

do $$
declare tabela text;
begin
  foreach tabela in array array['obrigacao_preparo','filho_ficha_reservada'] loop
    execute format('alter table public.%I enable row level security',tabela);
    execute format('revoke all on public.%I from public, anon, authenticated',tabela);
    execute format('grant select, insert, update(conteudo,versao) on public.%I to authenticated',tabela);
    execute format($policy$
      create policy apenas_titular_piloto on public.%I as restrictive for all to authenticated
      using (
        tenant_id='fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid
        and tenant_id=(select auth.uid())
        and (select axecloud_private.auth_modules_are_available())
        and public.piloto_zelador_ativo(tenant_id)
      )
    $policy$,tabela);
  end loop;
end $$;

create policy compromisso_da_casa on public.obrigacao_preparo for all to authenticated
using (exists (
  select from public.calendario_axe c where c.id=obrigacao_preparo.registro_id
  and c.tenant_id=obrigacao_preparo.tenant_id and c.tipo='Obrigação'
));
create policy filho_da_casa on public.filho_ficha_reservada for all to authenticated
using (exists (
  select from public.filhos_de_santo f where f.id=filho_ficha_reservada.registro_id
  and f.tenant_id=filho_ficha_reservada.tenant_id
));
notify pgrst, 'reload schema';
commit;
