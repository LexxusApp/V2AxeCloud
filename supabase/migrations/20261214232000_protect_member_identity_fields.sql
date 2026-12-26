BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='10s';
CREATE OR REPLACE FUNCTION public.protect_member_identity_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,public
AS $$
BEGIN
 IF ROW(NEW.id,NEW.tenant_id,NEW.lider_id,NEW.terreiro_id,NEW.user_id)
 IS NOT DISTINCT FROM ROW(OLD.id,OLD.tenant_id,OLD.lider_id,OLD.terreiro_id,OLD.user_id) THEN RETURN NEW; END IF;
 IF auth.role()='service_role' OR
 (coalesce(auth.role(),'')='' AND session_user IN ('postgres','supabase_admin','supabase_auth_admin')) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'O vínculo de identidade do membro só pode ser alterado pelo servidor autorizado.' USING ERRCODE='42501';
END $$;
REVOKE ALL ON FUNCTION public.protect_member_identity_fields() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.protect_member_identity_fields() TO service_role;
DROP TRIGGER IF EXISTS tr_protect_member_identity_fields ON public.filhos_de_santo;
CREATE TRIGGER tr_protect_member_identity_fields BEFORE UPDATE ON public.filhos_de_santo FOR EACH ROW EXECUTE FUNCTION public.protect_member_identity_fields();
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.filhos_de_santo'::regclass AND tgname='tr_protect_member_identity_fields' AND tgenabled='O') THEN RAISE EXCEPTION 'Member identity trigger not enabled'; END IF;
END $$;
COMMIT;
