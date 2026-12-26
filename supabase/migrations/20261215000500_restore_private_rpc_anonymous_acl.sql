BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
DO $check$
DECLARE target regprocedure;
DECLARE targets regprocedure[] := ARRAY[
 'public.piloto_mensagens(uuid,uuid,timestamptz,uuid)'::regprocedure,
 'public.piloto_cantina_lancamentos(uuid)'::regprocedure,
 'public.piloto_credito_loja(uuid)'::regprocedure];
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_db_role_setting s JOIN pg_roles r ON r.oid=s.setrole WHERE r.rolname='authenticator' AND array_to_string(s.setconfig,',') LIKE '%enforce_live_authenticated_session%') THEN
  RAISE EXCEPTION 'Expected PostgREST session hook not verified';
 END IF;
 FOREACH target IN ARRAY targets LOOP
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=target AND p.prosecdef AND pg_get_userbyid(p.proowner)='postgres' AND p.prosrc ILIKE '%piloto_validar_modulo%') THEN RAISE EXCEPTION 'Unexpected routine definition: %',target; END IF;
  IF NOT has_function_privilege('authenticated',target,'EXECUTE') OR NOT has_function_privilege('service_role',target,'EXECUTE') THEN RAISE EXCEPTION 'Expected signed-in/backend privileges missing: %',target; END IF;
  IF EXISTS (SELECT 1 FROM pg_policy pol JOIN pg_depend d ON d.classid='pg_policy'::regclass AND d.objid=pol.oid WHERE d.refclassid='pg_proc'::regclass AND d.refobjid=target) THEN RAISE EXCEPTION 'Policy dependency requires review: %',target; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.oid<>target AND p.prokind='f' AND p.prosrc ILIKE '%'||(SELECT proname FROM pg_proc WHERE oid=target)||'%' AND NOT p.prosecdef) THEN RAISE EXCEPTION 'Invoker routine dependency requires review: %',target; END IF;
 END LOOP;
END $check$;
REVOKE EXECUTE ON FUNCTION public.piloto_mensagens(uuid,uuid,timestamptz,uuid),public.piloto_cantina_lancamentos(uuid),public.piloto_credito_loja(uuid) FROM PUBLIC,anon;
DO $verify$
DECLARE target regprocedure;
BEGIN
 FOREACH target IN ARRAY ARRAY['public.piloto_mensagens(uuid,uuid,timestamptz,uuid)'::regprocedure,'public.piloto_cantina_lancamentos(uuid)'::regprocedure,'public.piloto_credito_loja(uuid)'::regprocedure] LOOP
  IF has_function_privilege('anon',target,'EXECUTE') OR NOT has_function_privilege('authenticated',target,'EXECUTE') OR NOT has_function_privilege('service_role',target,'EXECUTE') THEN RAISE EXCEPTION 'ACL verification failed: %',target; END IF;
 END LOOP;
END $verify$;
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'AX-11 committed' AS result;
