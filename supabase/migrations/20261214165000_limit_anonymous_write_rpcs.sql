BEGIN;
-- Mutating SECURITY DEFINER routines are not public, anonymous APIs. Existing
-- signed-in pilot operations remain usable; backend-only review/log routines
-- are restricted to the trusted service role.
DO $$ DECLARE routine record; BEGIN
 FOR routine IN
  SELECT p.oid,p.proname,p.oid::regprocedure AS signature FROM pg_proc p
  JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.prosecdef AND p.prorettype<>'trigger'::regtype
  AND has_function_privilege('anon',p.oid,'EXECUTE')
  AND pg_get_functiondef(p.oid) ~* '\m(insert|update|delete|execute)\M'
 LOOP
  EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC,anon',routine.signature);
  IF routine.proname IN ('review_terreiro_claim','connect_approved_terreiro_claim','log_system_event') THEN
   EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM authenticated',routine.signature);
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',routine.signature);
  ELSE
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated,service_role',routine.signature);
  END IF;
 END LOOP;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
