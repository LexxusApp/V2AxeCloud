BEGIN;
CREATE OR REPLACE FUNCTION public.enforce_live_authenticated_session()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
 IF auth.role()='authenticated' AND NOT axecloud_private.auth_identity_is_active() THEN
  RAISE EXCEPTION 'Sua sessão foi revogada. Entre novamente.' USING ERRCODE='PT401';
 END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_live_authenticated_session() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enforce_live_authenticated_session() TO anon,authenticated,service_role;
-- No previous hook was configured on this installation. Applies to table,
-- view and RPC requests before a SECURITY DEFINER function can bypass RLS.
ALTER ROLE authenticator SET pgrst.db_pre_request='public.enforce_live_authenticated_session';
NOTIFY pgrst,'reload schema';
NOTIFY pgrst,'reload config';
COMMIT;
