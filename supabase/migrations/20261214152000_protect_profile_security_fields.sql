BEGIN;

CREATE OR REPLACE FUNCTION public.protect_profile_security_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF ROW(NEW.id,NEW.tenant_id,NEW.role,NEW.is_admin_global,NEW.is_blocked,
         NEW.deleted_at,NEW.casa_verificada,NEW.portal_destaque,
         NEW.access_block_reason,NEW.access_blocked_at)
     IS DISTINCT FROM
     ROW(OLD.id,OLD.tenant_id,OLD.role,OLD.is_admin_global,OLD.is_blocked,
         OLD.deleted_at,OLD.casa_verificada,OLD.portal_destaque,
         OLD.access_block_reason,OLD.access_blocked_at) THEN
    IF auth.role() = 'service_role'
       OR (session_user IN ('postgres','supabase_admin') AND auth.role() IS NULL) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Account ownership and security fields can only be changed by the trusted server.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_protect_profile_security_fields ON public.perfil_lider;
CREATE TRIGGER tr_protect_profile_security_fields
BEFORE UPDATE OF id,tenant_id,role,is_admin_global,is_blocked,deleted_at,
  casa_verificada,portal_destaque,access_block_reason,access_blocked_at
ON public.perfil_lider FOR EACH ROW
EXECUTE FUNCTION public.protect_profile_security_fields();

-- A valid but previously issued JWT must not grant data access to a banned user.
CREATE OR REPLACE FUNCTION axecloud_private.auth_identity_is_active()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=auth.uid()
    AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now()));
$$;
REVOKE ALL ON FUNCTION axecloud_private.auth_identity_is_active() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION axecloud_private.auth_identity_is_active() TO authenticated,service_role;

CREATE OR REPLACE FUNCTION axecloud_private.auth_user_tenant_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(p.tenant_id,p.id) FROM public.perfil_lider p
  WHERE p.id=auth.uid() AND axecloud_private.auth_identity_is_active()
  UNION
  SELECT coalesce(f.tenant_id,f.lider_id) FROM public.filhos_de_santo f
  WHERE f.user_id=auth.uid() AND axecloud_private.auth_identity_is_active();
$$;

CREATE OR REPLACE FUNCTION axecloud_private.auth_lider_tenant_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, axecloud_private
AS $$
 SELECT coalesce(p.tenant_id,p.id) FROM public.perfil_lider p
 WHERE p.id=auth.uid() AND axecloud_private.auth_identity_is_active()
 AND (coalesce(p.tenant_id,p.id)=p.id OR NOT EXISTS(
   SELECT 1 FROM public.piloto_coadministradores c WHERE c.user_id=p.id))
 AND lower(coalesce(p.role,'')) IN ('admin','zelador','lider','leader')
 AND coalesce(p.is_blocked,false)=false AND p.deleted_at IS NULL;
$$;

COMMIT;
