begin;
set local lock_timeout='4s';
alter policy apenas_titular_piloto on public.obrigacao_preparo using (
 tenant_id in ('fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid,'2df1daaf-14fe-4226-8fe1-f5f561221183'::uuid)
 and tenant_id=(select auth.uid())
 and (select axecloud_private.auth_modules_are_available())
 and public.piloto_zelador_ativo(tenant_id)
);
do $$
declare tabela text;
begin
foreach tabela in array array['piloto_pedido_compras','piloto_preparo_categorias'] loop
execute format($policy$
 alter policy titular_piloto on public.%I using(
  tenant_id in ('fad75b91-d2eb-4805-b5a3-c19e8a073bed'::uuid,'2df1daaf-14fe-4226-8fe1-f5f561221183'::uuid)
  and registro_id=tenant_id and tenant_id=(select auth.uid())
  and (select axecloud_private.auth_modules_are_available()) and public.piloto_zelador_ativo(tenant_id)
 )
$policy$,tabela);
end loop;
end $$;
notify pgrst,'reload schema';
commit;
