BEGIN;
CREATE TABLE IF NOT EXISTS axecloud_private.platform_admin_identities (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON axecloud_private.platform_admin_identities FROM PUBLIC,anon,authenticated;
GRANT ALL ON axecloud_private.platform_admin_identities TO service_role;
-- The established platform owner, independently of user-editable profiles.
INSERT INTO axecloud_private.platform_admin_identities(user_id)
SELECT id FROM auth.users WHERE id='4fe0f0b2-3102-43ba-8639-89fb26a569a2'
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION axecloud_private.auth_is_global_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
 SELECT EXISTS (SELECT 1 FROM axecloud_private.platform_admin_identities a
 JOIN public.perfil_lider p ON p.id=a.user_id
 WHERE a.user_id=auth.uid() AND p.is_admin_global=true
 AND coalesce(p.is_blocked,false)=false AND p.deleted_at IS NULL
 AND axecloud_private.auth_identity_is_active());
$$;
CREATE OR REPLACE FUNCTION public.auth_is_global_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$ SELECT axecloud_private.auth_is_global_admin(); $$;
CREATE OR REPLACE FUNCTION public.is_admin_global()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$ SELECT axecloud_private.auth_is_global_admin(); $$;
CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$ SELECT axecloud_private.auth_is_global_admin(); $$;

CREATE OR REPLACE FUNCTION public.platform_session_is_active(p_user_id uuid,p_session_id uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
 SELECT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=p_user_id AND u.deleted_at IS NULL
 AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND (p_session_id IS NULL OR EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id=p_session_id
   AND s.user_id=u.id AND (s.not_after IS NULL OR s.not_after>now()))));
$$;
REVOKE ALL ON FUNCTION public.platform_session_is_active(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.platform_session_is_active(uuid,uuid) TO service_role;
COMMIT;
