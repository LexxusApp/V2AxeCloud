BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $guard$
DECLARE r regclass;
BEGIN
 FOR r IN SELECT unnest(ARRAY['public.support_tickets'::regclass,'public.support_messages'::regclass]) LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=r AND relrowsecurity AND pg_get_userbyid(relowner)='postgres') OR EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=r AND polpermissive) THEN RAISE EXCEPTION 'Support policy or ownership changed';END IF;
  IF NOT (has_table_privilege('service_role',r,'SELECT') AND has_table_privilege('service_role',r,'INSERT') AND has_table_privilege('service_role',r,'UPDATE') AND has_table_privilege('service_role',r,'DELETE')) THEN RAISE EXCEPTION 'Backend access incomplete';END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND p.prokind='f' AND p.prorettype<>'trigger'::regtype AND p.prosrc ~* '\msupport_(tickets|messages)\M' AND NOT p.prosecdef) THEN RAISE EXCEPTION 'Invoker dependency requires review';END IF;
 IF EXISTS(SELECT 1 FROM pg_views WHERE schemaname NOT IN ('pg_catalog','information_schema') AND definition ~* '\msupport_(tickets|messages)\M') THEN RAISE EXCEPTION 'View dependency requires review';END IF;
END $guard$;
REVOKE ALL ON TABLE public.support_tickets,public.support_messages FROM PUBLIC,anon,authenticated;
DO $verify$
DECLARE r regclass; role_name text; priv text;
BEGIN
 FOR r IN SELECT unnest(ARRAY['public.support_tickets'::regclass,'public.support_messages'::regclass]) LOOP
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
   FOREACH priv IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
    IF has_table_privilege(role_name,r,priv) THEN RAISE EXCEPTION 'Unexpected direct grant';END IF;
   END LOOP;
  END LOOP;
  FOREACH priv IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE'] LOOP
   IF NOT has_table_privilege('service_role',r,priv) THEN RAISE EXCEPTION 'Backend access changed';END IF;
  END LOOP;
 END LOOP;
END $verify$;
SET LOCAL ROLE service_role;
SELECT count(*) AS backend_ticket_count FROM public.support_tickets;
SELECT count(*) AS backend_message_count FROM public.support_messages;
RESET ROLE;
COMMIT;
SELECT 'AX-23 committed' AS result;
