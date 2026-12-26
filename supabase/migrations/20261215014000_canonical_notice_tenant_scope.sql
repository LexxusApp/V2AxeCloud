BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='35s';
DO $patch$
DECLARE r record; old_def text; new_def text; prior_acl aclitem[];
DECLARE before_access jsonb:='{}'; result_digest text; checked int:=0;
BEGIN
 IF EXISTS(SELECT 1 FROM public.filhos_de_santo WHERE tenant_id IS NULL OR lider_id IS DISTINCT FROM tenant_id) THEN RAISE EXCEPTION 'Legacy member references require reconciliation';END IF;
 IF EXISTS(SELECT 1 FROM public.piloto_comunicados_envios e JOIN public.filhos_de_santo f ON f.id=e.recipient WHERE f.tenant_id IS DISTINCT FROM e.tenant_id) THEN RAISE EXCEPTION 'Existing recipient mismatch';END IF;
 FOR r IN SELECT DISTINCT ON (s.user_id,f.tenant_id) s.user_id,s.id AS sid,f.tenant_id FROM auth.sessions s JOIN public.filhos_de_santo f ON f.user_id=s.user_id WHERE lower(btrim(coalesce(f.status,''))) IN ('ativo','active') AND public.platform_session_is_active(s.user_id,s.id) AND public.platform_module_access_state(f.tenant_id)='active' AND public.platform_module_access_state(s.user_id)='member' ORDER BY s.user_id,f.tenant_id,s.created_at DESC LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',r.user_id,'role','authenticated','session_id',r.sid)::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT md5(public.piloto_comunicados_listar(r.tenant_id)::text) INTO result_digest;
  EXECUTE 'RESET ROLE';
  before_access:=before_access||jsonb_build_object(r.user_id::text||':'||r.tenant_id::text,result_digest);
 END LOOP;
 FOR r IN SELECT * FROM (VALUES
 ('public.piloto_comunicados_assumir_destinatario(uuid,uuid,bigint,uuid,uuid)'::regprocedure,'6947e564a2799f029e6e4267078b25e1'),
 ('public.piloto_comunicados_iniciar_envio(uuid,uuid,bigint,uuid)'::regprocedure,'1f2c6d625a32aa433401941ac8df63b0'),
 ('public.piloto_comunicados_membro(uuid)'::regprocedure,'d5cc49511cdd47f0f0379e1df879fbd1'),
 ('public.piloto_comunicados_validar(uuid,jsonb)'::regprocedure,'ff619a0d71c1ac57c022c44d5e867762')
 ) AS x(target,fingerprint) LOOP
  SELECT pg_get_functiondef(p.oid),p.proacl INTO STRICT old_def,prior_acl FROM pg_proc p WHERE p.oid=r.target AND p.prosecdef AND pg_get_userbyid(p.proowner)='postgres';
  IF md5(old_def)<>r.fingerprint OR regexp_count(old_def,'f.lider_id=p_tenant')<>1 THEN RAISE EXCEPTION 'Definition changed: %',r.target;END IF;
  new_def:=replace(old_def,'(f.tenant_id=p_tenant or f.lider_id=p_tenant)','(f.tenant_id=p_tenant or (f.tenant_id is null and f.lider_id=p_tenant))');
  IF new_def=old_def OR regexp_count(new_def,'f.tenant_id is null and f.lider_id=p_tenant')<>1 THEN RAISE EXCEPTION 'Patch incomplete';END IF;
  EXECUTE new_def;
  IF (SELECT proacl FROM pg_proc WHERE oid=r.target) IS DISTINCT FROM prior_acl THEN RAISE EXCEPTION 'ACL changed';END IF;
 END LOOP;
 FOR r IN SELECT DISTINCT ON (s.user_id,f.tenant_id) s.user_id,s.id AS sid,f.tenant_id FROM auth.sessions s JOIN public.filhos_de_santo f ON f.user_id=s.user_id WHERE lower(btrim(coalesce(f.status,''))) IN ('ativo','active') AND public.platform_session_is_active(s.user_id,s.id) AND public.platform_module_access_state(f.tenant_id)='active' AND public.platform_module_access_state(s.user_id)='member' ORDER BY s.user_id,f.tenant_id,s.created_at DESC LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',r.user_id,'role','authenticated','session_id',r.sid)::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT md5(public.piloto_comunicados_listar(r.tenant_id)::text) INTO result_digest;
  EXECUTE 'RESET ROLE';
  IF result_digest IS DISTINCT FROM before_access->>(r.user_id::text||':'||r.tenant_id::text) THEN RAISE EXCEPTION 'Notice visibility changed';END IF;
  checked:=checked+1;
 END LOOP;
 IF checked=0 THEN RAISE EXCEPTION 'No member checks completed';END IF;
 RAISE NOTICE 'Notice lists unchanged for % active membership contexts',checked;
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'AX-18 committed' AS result;
