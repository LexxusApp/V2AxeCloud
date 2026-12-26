BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='45s';
DO $patch$
DECLARE target regprocedure:='public.can_read_library_material(uuid)'::regprocedure;
DECLARE r record; before_access jsonb:='{}'; visible_ids jsonb; prior_acl aclitem[]; checked int:=0; pairs int:=0;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=target AND prosecdef AND pg_get_userbyid(proowner)='postgres' AND md5(pg_get_functiondef(oid))='3f1cbe2d1fbe5a51e7447c3b6dad56bd') THEN RAISE EXCEPTION 'Library helper changed';END IF;
 IF EXISTS(SELECT 1 FROM public.biblioteca b WHERE b.visibilidade IS DISTINCT FROM 'casa' OR NOT EXISTS(SELECT 1 FROM public.perfil_lider p WHERE p.id=b.tenant_id AND coalesce(p.tenant_id,p.id)=p.id)) THEN RAISE EXCEPTION 'Library rows need compatibility review';END IF;
 IF EXISTS(SELECT 1 FROM public.filhos_de_santo f WHERE NOT EXISTS(SELECT 1 FROM public.perfil_lider p WHERE p.id=f.tenant_id AND coalesce(p.tenant_id,p.id)=p.id)) THEN RAISE EXCEPTION 'Noncanonical membership requires review';END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.biblioteca'::regclass AND polname='biblioteca private audience' AND NOT polpermissive) OR NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.biblioteca_comentarios'::regclass AND polname='biblioteca comments private audience' AND NOT polpermissive) THEN RAISE EXCEPTION 'Expected restrictive policies missing';END IF;
 SELECT proacl INTO prior_acl FROM pg_proc WHERE oid=target;
 FOR r IN SELECT DISTINCT ON (s.user_id) s.user_id,s.id FROM auth.sessions s WHERE public.platform_session_is_active(s.user_id,s.id) ORDER BY s.user_id,s.created_at DESC LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',r.user_id,'role','authenticated','session_id',r.id)::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT coalesce(jsonb_agg(id ORDER BY id),'[]') INTO visible_ids FROM public.biblioteca;
  EXECUTE 'RESET ROLE';
  before_access:=before_access||jsonb_build_object(r.user_id::text,visible_ids);
 END LOOP;
 EXECUTE $ddl$
 CREATE OR REPLACE FUNCTION public.can_read_library_material(p_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog','public','pg_temp'
 AS $body$
 SELECT EXISTS (
  SELECT 1 FROM public.biblioteca b WHERE b.id=p_id AND (
   (SELECT axecloud_private.auth_is_global_admin())
   OR b.tenant_id IN (SELECT axecloud_private.auth_lider_tenant_ids())
   OR public.piloto_tem_permissao(b.tenant_id,auth.uid(),'library','visualizar')
   OR EXISTS (
    SELECT 1 FROM public.filhos_de_santo f
    WHERE f.user_id=(SELECT auth.uid())
      AND coalesce(f.tenant_id,f.lider_id)=b.tenant_id
      AND (b.visibilidade='casa' OR f.id=ANY(b.destinatarios))
   )
  )
 );
 $body$;
 $ddl$;
 IF (SELECT proacl FROM pg_proc WHERE oid=target) IS DISTINCT FROM prior_acl THEN RAISE EXCEPTION 'Library helper ACL changed';END IF;
 FOR r IN SELECT DISTINCT ON (s.user_id) s.user_id,s.id FROM auth.sessions s WHERE public.platform_session_is_active(s.user_id,s.id) ORDER BY s.user_id,s.created_at DESC LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',r.user_id,'role','authenticated','session_id',r.id)::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT coalesce(jsonb_agg(id ORDER BY id),'[]') INTO visible_ids FROM public.biblioteca;
  EXECUTE 'RESET ROLE';
  IF visible_ids IS DISTINCT FROM before_access->r.user_id::text THEN RAISE EXCEPTION 'Existing library visibility changed, aborting';END IF;
  checked:=checked+1;
  pairs:=pairs+jsonb_array_length(visible_ids);
 END LOOP;
 IF checked=0 THEN RAISE EXCEPTION 'No active users tested';END IF;
 RAISE NOTICE 'Active library identities checked=%, authorized material-user pairs preserved=%',checked,pairs;
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'AX-17 committed' AS result;
