BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $preflight$
DECLARE target regprocedure := 'public.piloto_pode_ler_entrega(uuid)'::regprocedure;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=target AND prosecdef AND pg_get_userbyid(proowner)='postgres' AND prosrc ILIKE '%lower(f.email)=lower(u.email)%' AND prosrc ILIKE '%f.user_id=u.id%') THEN RAISE EXCEPTION 'Unexpected delivery helper definition';END IF;
 IF EXISTS(SELECT 1 FROM public.pedidos p JOIN public.filhos_de_santo f ON f.id=p.filho_id AND f.tenant_id=p.tenant_id JOIN auth.users u ON (lower(f.email)=lower(u.email) OR lower(u.email)='f_'||f.id::text||'@axecloud.internal') WHERE lower(coalesce(f.status::text,'')) IN ('ativo','active') AND f.user_id IS DISTINCT FROM u.id) THEN RAISE EXCEPTION 'Existing legacy email access needs reconciliation';END IF;
 IF EXISTS(SELECT 1 FROM public.pedidos p JOIN public.filhos_de_santo f ON f.id=p.filho_id AND f.tenant_id=p.tenant_id WHERE lower(coalesce(f.status::text,'')) IN ('ativo','active') AND f.user_id IS NULL) THEN RAISE EXCEPTION 'Existing unlinked active order member needs reconciliation';END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='piloto_entregas_pedidos' AND policyname='delegated_store_deliveries_read' AND qual LIKE '%piloto_tem_permissao%') THEN RAISE EXCEPTION 'Expected delegated read policy missing';END IF;
 IF NOT has_function_privilege('authenticated',target,'EXECUTE') THEN RAISE EXCEPTION 'Expected client privilege missing';END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION public.piloto_pode_ler_entrega(p_pedido uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
 SELECT EXISTS(SELECT 1 FROM public.pedidos p WHERE p.id=p_pedido AND (p.tenant_id=auth.uid() OR EXISTS(
  SELECT 1 FROM public.filhos_de_santo f JOIN auth.users u ON u.id=auth.uid()
  WHERE f.id=p.filho_id AND f.tenant_id=p.tenant_id
  AND lower(coalesce(f.status::text,'')) IN ('ativo','active') AND f.user_id=u.id
 )));
$function$;
DO $verify$
DECLARE r record; checked int:=0; denied int:=0; foreign_id uuid;
BEGIN
 FOR r IN SELECT p.id AS order_id,f.user_id,p.tenant_id FROM public.pedidos p JOIN public.filhos_de_santo f ON f.id=p.filho_id AND f.tenant_id=p.tenant_id WHERE lower(coalesce(f.status::text,'')) IN ('ativo','active') AND f.user_id IS NOT NULL LOOP
  SELECT u.id INTO foreign_id FROM auth.users u WHERE u.id<>r.user_id AND u.id<>r.tenant_id LIMIT 1;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',r.user_id,'role','authenticated')::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF NOT public.piloto_pode_ler_entrega(r.order_id) THEN RAISE EXCEPTION 'Canonical order member denied';END IF;
  checked:=checked+1;
  IF foreign_id IS NOT NULL THEN
   PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',foreign_id,'role','authenticated')::text,true);
   IF public.piloto_pode_ler_entrega(r.order_id) THEN RAISE EXCEPTION 'Foreign identity accepted';END IF;
   denied:=denied+1;
  END IF;
  EXECUTE 'RESET ROLE';
 END LOOP;
 IF NOT has_function_privilege('authenticated','public.piloto_pode_ler_entrega(uuid)','EXECUTE') THEN RAISE EXCEPTION 'Client permission changed';END IF;
 RAISE NOTICE 'Canonical member checks %, unrelated identities denied %',checked,denied;
END $verify$;
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'AX-13 committed' AS result;
