BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
DO $check$
DECLARE target regprocedure := 'public.piloto_radar_autorizar(uuid)'::regprocedure;
DECLARE caller regprocedure := 'public.piloto_radar_salvar(uuid,jsonb,bigint)'::regprocedure;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=target AND prosecdef AND pg_get_userbyid(proowner)='postgres' AND prosrc ILIKE '%piloto_validar_modulo%') THEN RAISE EXCEPTION 'Unexpected helper definition'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=caller AND prosecdef AND pg_get_userbyid(proowner)='postgres' AND prosrc ILIKE '%piloto_radar_autorizar%') THEN RAISE EXCEPTION 'Unexpected caller definition'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f' AND p.oid NOT IN(target,caller) AND p.prosrc ILIKE '%piloto_radar_autorizar%') THEN RAISE EXCEPTION 'Additional caller needs review';END IF;
 IF EXISTS(SELECT 1 FROM pg_depend d WHERE d.refclassid='pg_proc'::regclass AND d.refobjid=target) THEN RAISE EXCEPTION 'Additional dependency needs review';END IF;
 IF NOT has_function_privilege('authenticated',caller,'EXECUTE') OR NOT has_function_privilege('service_role',caller,'EXECUTE') OR NOT has_function_privilege('service_role',target,'EXECUTE') THEN RAISE EXCEPTION 'Unexpected grants';END IF;
END $check$;
REVOKE EXECUTE ON FUNCTION public.piloto_radar_autorizar(uuid) FROM PUBLIC,anon,authenticated;
DO $verify$
DECLARE target regprocedure := 'public.piloto_radar_autorizar(uuid)'::regprocedure;
BEGIN
 IF has_function_privilege('anon',target,'EXECUTE') OR has_function_privilege('authenticated',target,'EXECUTE') OR NOT has_function_privilege('service_role',target,'EXECUTE') OR NOT has_function_privilege('postgres',target,'EXECUTE') THEN RAISE EXCEPTION 'Helper ACL mismatch';END IF;
 IF NOT has_function_privilege('authenticated','public.piloto_radar_salvar(uuid,jsonb,bigint)','EXECUTE') OR NOT has_function_privilege('authenticated','public.piloto_radar_ler(uuid)','EXECUTE') THEN RAISE EXCEPTION 'Radar client access changed'; END IF;
END $verify$;
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'AX-12 committed' AS result;
