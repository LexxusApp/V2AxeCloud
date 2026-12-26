BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
DO $check$
DECLARE target regprocedure := 'public.piloto_comunicados_json(public.piloto_comunicados,boolean)'::regprocedure;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=target AND prosecdef AND pg_get_userbyid(proowner)='postgres') THEN
  RAISE EXCEPTION 'Unexpected helper owner or definition';
 END IF;
 IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='public' AND p.proname IN ('piloto_comunicados_iniciar_envio','piloto_comunicados_listar','piloto_comunicados_restaurar','piloto_comunicados_salvar')
     AND p.prosecdef AND pg_get_userbyid(p.proowner)='postgres' AND has_function_privilege('authenticated',p.oid,'EXECUTE') AND p.prosrc ILIKE '%piloto_comunicados_json%') <> 4 THEN
  RAISE EXCEPTION 'Unexpected caller permissions or definitions';
 END IF;
 IF NOT has_function_privilege('service_role',target,'EXECUTE') THEN RAISE EXCEPTION 'Backend ACL drift'; END IF;
END
$check$;
REVOKE EXECUTE ON FUNCTION public.piloto_comunicados_json(public.piloto_comunicados,boolean) FROM PUBLIC, anon, authenticated;
DO $verify$
DECLARE target regprocedure := 'public.piloto_comunicados_json(public.piloto_comunicados,boolean)'::regprocedure;
BEGIN
 IF has_function_privilege('anon',target,'EXECUTE') OR has_function_privilege('authenticated',target,'EXECUTE') OR NOT has_function_privilege('service_role',target,'EXECUTE') OR NOT has_function_privilege('postgres',target,'EXECUTE') THEN
   RAISE EXCEPTION 'Helper ACL verification failed';
 END IF;
 IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('piloto_comunicados_iniciar_envio','piloto_comunicados_listar','piloto_comunicados_restaurar','piloto_comunicados_salvar') AND has_function_privilege('authenticated',p.oid,'EXECUTE'))<>4 THEN RAISE EXCEPTION 'Public caller ACL changed'; END IF;
END
$verify$;
COMMIT;
SELECT 'AX-10 committed' AS result;
