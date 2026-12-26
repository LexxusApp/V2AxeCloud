BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
DO $patch$
DECLARE helper regprocedure:='public.piloto_comunicados_membro(uuid)'::regprocedure;
DECLARE stock regprocedure:='public.piloto_salvar_estoque(uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure;
DECLARE before_def text; after_def text; grants aclitem[];
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=helper AND prosecdef AND pg_get_userbyid(proowner)='postgres' AND md5(pg_get_functiondef(oid))='d5cc49511cdd47f0f0379e1df879fbd1') THEN RAISE EXCEPTION 'Communication helper definition changed';END IF;
 IF EXISTS(SELECT 1 FROM pg_depend WHERE refclassid='pg_proc'::regclass AND refobjid=helper) THEN RAISE EXCEPTION 'Helper dependency needs review';END IF;
 IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f' AND p.oid<>helper AND p.prosrc ILIKE '%piloto_comunicados_membro%' AND p.proname IN ('piloto_comunicados_autorizar','piloto_comunicados_listar') AND p.prosecdef AND pg_get_userbyid(p.proowner)='postgres')<>2 THEN RAISE EXCEPTION 'Expected callers missing';END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f' AND p.oid<>helper AND p.prosrc ILIKE '%piloto_comunicados_membro%' AND p.proname NOT IN ('piloto_comunicados_autorizar','piloto_comunicados_listar')) THEN RAISE EXCEPTION 'Additional caller needs review';END IF;
 IF NOT has_function_privilege('service_role',helper,'EXECUTE') THEN RAISE EXCEPTION 'Backend grant missing';END IF;
 IF EXISTS(SELECT 1 FROM public.almoxarifado WHERE tenant_id IS NULL OR lider_id IS DISTINCT FROM tenant_id) THEN RAISE EXCEPTION 'Stock legacy data needs reconciliation';END IF;
 SELECT pg_get_functiondef(p.oid),p.proacl INTO STRICT before_def,grants FROM pg_proc p WHERE p.oid=stock AND p.prosecdef AND pg_get_userbyid(p.proowner)='postgres';
 IF md5(before_def)<>'6f126b6ed05e1c7fd61f977b6b25c732' OR regexp_count(before_def,'lider_id=actor')<>2 THEN RAISE EXCEPTION 'Stock definition changed';END IF;
 after_def:=replace(before_def,'coalesce(f.tenant_id=p_tenant,false) or coalesce(f.lider_id=actor,false)','coalesce(f.tenant_id=p_tenant,false) or (f.tenant_id is null and coalesce(f.lider_id=p_tenant,false))');
 after_def:=replace(after_def,'a.tenant_id=p_tenant or a.lider_id=actor','a.tenant_id=p_tenant or (a.tenant_id is null and a.lider_id=p_tenant)');
 IF regexp_count(after_def,'lider_id=actor')<>0 OR after_def=before_def THEN RAISE EXCEPTION 'Incomplete stock patch';END IF;
 EXECUTE after_def;
 IF (SELECT proacl FROM pg_proc WHERE oid=stock) IS DISTINCT FROM grants THEN RAISE EXCEPTION 'Stock ACL changed';END IF;
END $patch$;
REVOKE EXECUTE ON FUNCTION public.piloto_comunicados_membro(uuid) FROM PUBLIC,anon,authenticated;
DO $verify$
DECLARE r record; stock_checks int:=0; comm_checks int:=0; helper_denials int:=0;
BEGIN
 IF has_function_privilege('authenticated','public.piloto_comunicados_membro(uuid)','EXECUTE') OR has_function_privilege('anon','public.piloto_comunicados_membro(uuid)','EXECUTE') OR NOT has_function_privilege('service_role','public.piloto_comunicados_membro(uuid)','EXECUTE') THEN RAISE EXCEPTION 'Helper ACL mismatch';END IF;
 FOR r IN SELECT c.user_id,c.tenant_id FROM public.piloto_coadministradores c WHERE c.ativo AND public.platform_module_access_state(c.tenant_id)='active' AND public.platform_module_access_state(c.user_id)='member' LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',r.user_id,'role','authenticated')::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM public.piloto_comunicados_listar(r.tenant_id);
  comm_checks:=comm_checks+1;
  BEGIN PERFORM public.piloto_comunicados_membro(r.tenant_id);RAISE EXCEPTION 'Direct internal helper callable';EXCEPTION WHEN insufficient_privilege THEN helper_denials:=helper_denials+1;END;
  EXECUTE 'RESET ROLE';
 END LOOP;
 FOR r IN SELECT c.user_id,c.tenant_id,a.id FROM public.piloto_coadministradores c JOIN LATERAL (SELECT id FROM public.almoxarifado WHERE tenant_id<>c.tenant_id LIMIT 1) a ON true WHERE c.ativo AND c.permissoes->>'inventory'='gerenciar' AND public.platform_module_access_state(c.tenant_id)='active' AND public.platform_module_access_state(c.user_id)='member' LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',r.user_id,'role','authenticated')::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF public.piloto_validar_modulo(r.tenant_id,'inventory','gerenciar') IS DISTINCT FROM r.user_id THEN RAISE EXCEPTION 'Existing stock grant rejected';END IF;
  BEGIN PERFORM public.piloto_salvar_estoque(r.tenant_id,r.id,NULL,NULL,NULL);RAISE EXCEPTION 'Foreign stock accepted';EXCEPTION WHEN insufficient_privilege THEN stock_checks:=stock_checks+1;END;
  EXECUTE 'RESET ROLE';
 END LOOP;
 IF comm_checks=0 OR stock_checks=0 THEN RAISE EXCEPTION 'No eligible verification fixtures';END IF;
 RAISE NOTICE 'Communication access preserved=%, internal helper denials=%, stock cross-house denials=%',comm_checks,helper_denials,stock_checks;
END $verify$;
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'AX-15 and AX-16 committed' AS result;
