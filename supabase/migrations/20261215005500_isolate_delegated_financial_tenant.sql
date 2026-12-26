BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
DO $patch$
DECLARE r record; before_def text; after_def text; grants aclitem[];
BEGIN
 IF EXISTS(SELECT 1 FROM public.financeiro WHERE tenant_id IS NULL) OR EXISTS(SELECT 1 FROM public.filhos_de_santo WHERE tenant_id IS NULL) THEN RAISE EXCEPTION 'Legacy tenantless records require separate review';END IF;
 IF EXISTS(SELECT 1 FROM public.piloto_coadministradores c JOIN public.financeiro f ON f.lider_id=c.user_id AND f.tenant_id IS DISTINCT FROM c.tenant_id WHERE c.ativo AND (c.permissoes->>'finance'='gerenciar' OR c.permissoes->>'cantina'='gerenciar') AND f.categoria IN ('Mensalidade','Cantina')) THEN RAISE EXCEPTION 'Existing actor-based finance scope needs reconciliation';END IF;
 IF EXISTS(SELECT 1 FROM public.piloto_coadministradores c JOIN public.filhos_de_santo f ON f.lider_id=c.user_id AND f.tenant_id IS DISTINCT FROM c.tenant_id WHERE c.ativo AND (c.permissoes->>'finance'='gerenciar' OR c.permissoes->>'cantina'='gerenciar')) THEN RAISE EXCEPTION 'Existing actor-based member scope needs reconciliation';END IF;
 FOR r IN SELECT * FROM (VALUES
 ('public.piloto_liquidar_cantina(uuid,uuid,uuid,jsonb)'::regprocedure,'983cbe9819d563b8c1bde937f84ba17f',5),
 ('public.piloto_liquidar_mensalidade(uuid,uuid,date,numeric,uuid)'::regprocedure,'a5e47cc05656d584f2722f03e5508009',2),
 ('public.piloto_reabrir_mensalidade(uuid,uuid,date,numeric,uuid)'::regprocedure,'f944c415a2764ae141dc2ea1caf5d84a',2)
 ) AS x(target,fingerprint,n) LOOP
  SELECT pg_get_functiondef(p.oid),p.proacl INTO STRICT before_def,grants FROM pg_proc p WHERE p.oid=r.target AND p.prosecdef AND pg_get_userbyid(p.proowner)='postgres';
  IF md5(before_def)<>r.fingerprint OR regexp_count(before_def,'lider_id=actor')<>r.n THEN RAISE EXCEPTION 'Definition changed: %',r.target;END IF;
  IF NOT has_function_privilege('authenticated',r.target,'EXECUTE') OR NOT has_function_privilege('service_role',r.target,'EXECUTE') THEN RAISE EXCEPTION 'Unexpected grants';END IF;
  after_def:=replace(before_def,'tenant_id=p_tenant or lider_id=actor','tenant_id=p_tenant or (tenant_id is null and lider_id=p_tenant)');
  after_def:=replace(after_def,'coalesce(f.tenant_id=p_tenant,false) or coalesce(f.lider_id=actor,false)','coalesce(f.tenant_id=p_tenant,false) or (f.tenant_id is null and coalesce(f.lider_id=p_tenant,false))');
  after_def:=replace(after_def,'coalesce(actual.tenant_id=p_tenant,false) or coalesce(actual.lider_id=actor,false)','coalesce(actual.tenant_id=p_tenant,false) or (actual.tenant_id is null and coalesce(actual.lider_id=p_tenant,false))');
  IF after_def=before_def OR regexp_count(after_def,'lider_id=actor')<>0 THEN RAISE EXCEPTION 'Patch incomplete: %',r.target;END IF;
  EXECUTE after_def;
  IF (SELECT proacl FROM pg_proc WHERE oid=r.target) IS DISTINCT FROM grants OR NOT has_function_privilege('authenticated',r.target,'EXECUTE') OR NOT has_function_privilege('service_role',r.target,'EXECUTE') THEN RAISE EXCEPTION 'ACL changed: %',r.target;END IF;
 END LOOP;
END $patch$;
DO $test$
DECLARE r record; checked int:=0; denials int:=0;
BEGIN
 FOR r IN SELECT c.user_id,c.tenant_id,f.id FROM public.piloto_coadministradores c JOIN LATERAL (SELECT id FROM public.financeiro WHERE tenant_id<>c.tenant_id AND categoria='Mensalidade' LIMIT 1) f ON true WHERE c.ativo AND c.permissoes->>'finance'='gerenciar' AND public.platform_module_access_state(c.tenant_id)='active' AND public.platform_module_access_state(c.user_id)='member' LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',r.user_id,'role','authenticated')::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF public.piloto_validar_modulo(r.tenant_id,'finance','gerenciar') IS DISTINCT FROM r.user_id THEN RAISE EXCEPTION 'Existing finance grant rejected';END IF;
  checked:=checked+1;
  BEGIN
   PERFORM public.piloto_liquidar_mensalidade(r.tenant_id,r.id,current_date-1,1,gen_random_uuid());
   RAISE EXCEPTION 'Foreign monthly settlement accepted';
  EXCEPTION WHEN insufficient_privilege THEN denials:=denials+1;END;
  BEGIN
   PERFORM public.piloto_reabrir_mensalidade(r.tenant_id,r.id,current_date-1,1,gen_random_uuid());
   RAISE EXCEPTION 'Foreign monthly reopening accepted';
  EXCEPTION WHEN insufficient_privilege THEN denials:=denials+1;END;
  EXECUTE 'RESET ROLE';
 END LOOP;
 IF checked=0 THEN RAISE EXCEPTION 'No finance delegate to verify';END IF;
 RAISE NOTICE 'Finance delegate grants preserved=%, cross-house operations denied=%',checked,denials;
END $test$;
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'AX-14 committed' AS result;
