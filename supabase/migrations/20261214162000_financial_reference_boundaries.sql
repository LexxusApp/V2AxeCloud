BEGIN;
CREATE OR REPLACE FUNCTION axecloud_private.financial_references_allowed(
 p_id uuid,p_tenant uuid,p_lider uuid,p_filho uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
 WITH target AS (
  SELECT coalesce((SELECT coalesce(p.tenant_id,p.id) FROM public.perfil_lider p
    WHERE p.id=coalesce(p_tenant,p_lider)),p_tenant,p_lider) AS house
 ), authorized AS (
  SELECT house FROM target WHERE house IS NOT NULL AND (
   axecloud_private.auth_is_global_admin()
   OR house IN (SELECT axecloud_private.auth_lider_tenant_ids())
   OR public.piloto_tem_permissao(house,auth.uid(),'finance','gerenciar'))
 )
 SELECT EXISTS (SELECT 1 FROM authorized a WHERE
  -- Existing legacy references may remain unchanged when an authorized house
  -- edits the amount/description. They cannot be copied into a new record.
  EXISTS (SELECT 1 FROM public.financeiro x WHERE x.id=p_id
   AND x.tenant_id IS NOT DISTINCT FROM p_tenant
   AND x.lider_id IS NOT DISTINCT FROM p_lider
   AND x.filho_id IS NOT DISTINCT FROM p_filho)
  OR (
   (p_lider IS NULL OR p_lider=a.house
    OR EXISTS (SELECT 1 FROM public.perfil_lider p WHERE p.id=p_lider AND coalesce(p.tenant_id,p.id)=a.house)
    OR EXISTS (SELECT 1 FROM public.filhos_de_santo f WHERE f.user_id=p_lider AND coalesce(f.tenant_id,f.lider_id)=a.house))
   AND (p_filho IS NULL OR EXISTS (SELECT 1 FROM public.filhos_de_santo f
    WHERE f.id=p_filho AND coalesce(f.tenant_id,f.lider_id)=a.house))
  ));
$$;
REVOKE ALL ON FUNCTION axecloud_private.financial_references_allowed(uuid,uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION axecloud_private.financial_references_allowed(uuid,uuid,uuid,uuid) TO authenticated,service_role;
DROP POLICY IF EXISTS axecloud_financial_reference_boundary ON public.financeiro;
CREATE POLICY axecloud_financial_reference_boundary ON public.financeiro
AS RESTRICTIVE FOR ALL TO authenticated USING (true)
WITH CHECK (axecloud_private.financial_references_allowed(id,tenant_id,lider_id,filho_id));
COMMIT;
