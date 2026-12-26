-- Incident 2026-12-14: SECURITY DEFINER makes current_user the function owner.
-- Never use that identity to authorize a browser's profile update.
CREATE OR REPLACE FUNCTION public.prevent_admin_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND COALESCE(NEW.is_admin_global, false))
     OR (TG_OP = 'UPDATE' AND NEW.is_admin_global IS DISTINCT FROM OLD.is_admin_global) THEN
    IF auth.role() = 'service_role'
       OR (session_user IN ('postgres', 'supabase_admin') AND auth.role() IS NULL) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Global administrator privileges can only be changed by the trusted server.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_prevent_admin_escalation ON public.perfil_lider;
CREATE TRIGGER tr_prevent_admin_escalation
BEFORE INSERT OR UPDATE OF is_admin_global ON public.perfil_lider
FOR EACH ROW EXECUTE FUNCTION public.prevent_admin_escalation();
