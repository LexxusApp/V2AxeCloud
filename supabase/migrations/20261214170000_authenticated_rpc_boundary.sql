CREATE OR REPLACE FUNCTION public.enforce_live_authenticated_session()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
 -- Public website operations use their validated server routes. Anonymous
 -- callers cannot invoke database routines directly, including read routines.
 IF auth.role()='anon' AND coalesce(current_setting('request.path',true),'') ~ '^/(rest/v1/)?rpc/' THEN
  RAISE EXCEPTION 'Entre na sua conta para acessar esta função.' USING ERRCODE='PT401';
 END IF;
 IF auth.role()='authenticated' AND NOT axecloud_private.auth_identity_is_active() THEN
  RAISE EXCEPTION 'Sua sessão foi revogada. Entre novamente.' USING ERRCODE='PT401';
 END IF;
END;
$$;
NOTIFY pgrst,'reload schema';
