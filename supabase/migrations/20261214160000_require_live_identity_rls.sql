BEGIN;
-- Restrictive policies are ANDed with existing tenant/module policies. They
-- grant no additional access, and do not affect anonymous public reads or the
-- trusted service_role. Evaluate the live identity once per statement.
DO $$ DECLARE relation record; BEGIN
 FOR relation IN
  SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE c.relkind IN ('r','p') AND c.relrowsecurity
  AND (n.nspname='public' OR (n.nspname='storage' AND c.relname='objects'))
 LOOP
  EXECUTE format('DROP POLICY IF EXISTS axecloud_live_identity ON %I.%I',relation.nspname,relation.relname);
  EXECUTE format('CREATE POLICY axecloud_live_identity ON %I.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT axecloud_private.auth_identity_is_active())) WITH CHECK ((SELECT axecloud_private.auth_identity_is_active()))',relation.nspname,relation.relname);
 END LOOP;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
