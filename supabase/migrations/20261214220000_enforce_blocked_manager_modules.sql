BEGIN;

CREATE OR REPLACE FUNCTION public.platform_module_access_state(p_user_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,axecloud_private
AS $$
DECLARE p public.perfil_lider; s public.subscriptions; permanent boolean;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p_user_id AND u.deleted_at IS NULL
   AND (u.banned_until IS NULL OR u.banned_until<=now())) THEN RETURN 'revoked'; END IF;
 SELECT * INTO p FROM public.perfil_lider WHERE id=p_user_id;
 IF NOT FOUND THEN RETURN 'member'; END IF;
 IF p.deleted_at IS NOT NULL THEN RETURN 'deleted'; END IF;
 IF p.is_blocked AND p.access_block_reason IS DISTINCT FROM 'subscription_expired' THEN RETURN 'blocked'; END IF;
 IF p.is_admin_global AND EXISTS(SELECT 1 FROM axecloud_private.platform_admin_identities a WHERE a.user_id=p_user_id)
 THEN RETURN 'active'; END IF;
 SELECT * INTO s FROM public.subscriptions WHERE id=p_user_id;
 permanent:=regexp_replace(lower(coalesce(s.plan,'premium')),'[ _-]','','g') IN ('vita','planovita','cortesia');
 IF permanent AND (s.status IS NULL OR s.status='active') THEN RETURN 'active'; END IF;
 IF s.status='active' AND s.expires_at IS NOT NULL
   AND (s.expires_at AT TIME ZONE 'America/Sao_Paulo')::date >= (now() AT TIME ZONE 'America/Sao_Paulo')::date
 THEN RETURN 'active'; END IF;
 RETURN 'subscription_expired';
END $$;
REVOKE ALL ON FUNCTION public.platform_module_access_state(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.platform_module_access_state(uuid) TO service_role;

CREATE OR REPLACE FUNCTION axecloud_private.auth_modules_are_available()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,axecloud_private
AS $$ SELECT axecloud_private.auth_identity_is_active()
 AND public.platform_module_access_state(auth.uid()) IN ('active','member'); $$;
REVOKE ALL ON FUNCTION axecloud_private.auth_modules_are_available() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION axecloud_private.auth_modules_are_available() TO authenticated,service_role;

-- Restrictive rules also cover direct REST/Storage calls and older cached clients.
DO $$ DECLARE row record; BEGIN
 FOR row IN SELECT DISTINCT schemaname,tablename FROM pg_policies
 WHERE policyname='axecloud_live_identity' AND (schemaname='public' OR (schemaname='storage' AND tablename='objects'))
 AND NOT (schemaname='public' AND tablename IN ('perfil_lider','subscriptions')) LOOP
  EXECUTE format('DROP POLICY IF EXISTS axecloud_module_access ON %I.%I',row.schemaname,row.tablename);
  EXECUTE format('CREATE POLICY axecloud_module_access ON %I.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT axecloud_private.auth_modules_are_available())) WITH CHECK ((SELECT axecloud_private.auth_modules_are_available()))',row.schemaname,row.tablename);
 END LOOP;
END $$;

-- A SECURITY DEFINER RPC can bypass table RLS: enforce the boundary before dispatch.
CREATE OR REPLACE FUNCTION public.enforce_live_authenticated_session()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $$ DECLARE state text; route text:=coalesce(current_setting('request.path',true),''); BEGIN
 IF auth.role()='anon' AND route ~ '^/(rest/v1/)?rpc/' THEN
  RAISE EXCEPTION 'Entre na sua conta para acessar esta função.' USING ERRCODE='PT401';
 END IF;
 IF auth.role()='authenticated' THEN
  IF NOT axecloud_private.auth_identity_is_active() THEN
   RAISE EXCEPTION 'Sua sessão foi revogada. Entre novamente.' USING ERRCODE='PT401';
  END IF;
  state:=public.platform_module_access_state(auth.uid());
  IF state NOT IN ('active','member') AND NOT (
    route ~ '^/(rest/v1/)?(perfil_lider|subscriptions)$'
    AND current_setting('request.method',true) IN ('GET','HEAD')) THEN
   IF state='subscription_expired' THEN
    RAISE EXCEPTION 'Sua assinatura venceu. Renove para acessar os módulos.' USING ERRCODE='PT403',HINT='SUBSCRIPTION_REQUIRED';
   END IF;
   RAISE EXCEPTION 'O acesso a esta casa está suspenso.' USING ERRCODE='PT403',HINT='TENANT_BLOCKED';
  END IF;
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
