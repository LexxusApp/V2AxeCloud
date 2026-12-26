CREATE OR REPLACE FUNCTION axecloud_private.auth_identity_is_active()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
 SELECT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=auth.uid()
 AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND (nullif(auth.jwt()->>'session_id','') IS NULL OR EXISTS (
   SELECT 1 FROM auth.sessions s WHERE s.user_id=u.id
   AND s.id::text=auth.jwt()->>'session_id'
   AND (s.not_after IS NULL OR s.not_after>now()))));
$$;
