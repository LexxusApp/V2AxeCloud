BEGIN;
-- Disposable identities and all changes are rolled back. No provider calls/jobs.
INSERT INTO auth.users(id,email,aud,role,created_at,updated_at)
VALUES('11111111-2222-4333-8444-555555555551','module-access-rollback@example.invalid','authenticated','authenticated',now(),now());
INSERT INTO public.perfil_lider(id,tenant_id,email,nome_terreiro,role,is_blocked)
VALUES('11111111-2222-4333-8444-555555555551','11111111-2222-4333-8444-555555555551','module-access-rollback@example.invalid','TESTE EM ROLLBACK','admin',false);
INSERT INTO public.subscriptions(id,status,plan,expires_at,billing_cycle)
VALUES('11111111-2222-4333-8444-555555555551','active','premium',now()-interval '2 days','monthly')
ON CONFLICT(id) DO UPDATE SET status='active',plan='premium',expires_at=now()-interval '2 days';
DO $$ DECLARE actor_id uuid:='11111111-2222-4333-8444-555555555551'; BEGIN
 IF public.platform_module_access_state(actor_id)<>'subscription_expired' THEN RAISE EXCEPTION 'Expired subscription accepted'; END IF;
 UPDATE public.subscriptions SET expires_at=now()+interval '3 days' WHERE subscriptions.id=actor_id;
 IF public.platform_module_access_state(actor_id)<>'active' THEN RAISE EXCEPTION 'Active subscription denied'; END IF;
 UPDATE public.perfil_lider SET is_blocked=true,access_block_reason='manual' WHERE perfil_lider.id=actor_id;
 IF public.platform_module_access_state(actor_id)<>'blocked' THEN RAISE EXCEPTION 'Manual block accepted'; END IF;
 UPDATE public.perfil_lider SET is_blocked=false,access_block_reason=null WHERE perfil_lider.id=actor_id;
 UPDATE public.subscriptions SET plan='vita',expires_at=now()-interval '3 days' WHERE subscriptions.id=actor_id;
 IF public.platform_module_access_state(actor_id)<>'active' THEN RAISE EXCEPTION 'Lifetime plan denied'; END IF;
 UPDATE public.subscriptions SET plan='premium',expires_at=((now() AT TIME ZONE 'America/Sao_Paulo')::date + time '23:59:59') AT TIME ZONE 'America/Sao_Paulo' WHERE subscriptions.id=actor_id;
 IF public.platform_module_access_state(actor_id)<>'active' THEN RAISE EXCEPTION 'Due-day access denied'; END IF;
 UPDATE public.subscriptions SET expires_at=now()-interval '2 days' WHERE subscriptions.id=actor_id;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"11111111-2222-4333-8444-555555555551","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF axecloud_private.auth_modules_are_available() THEN RAISE EXCEPTION 'Blocked actor passed RLS guard'; END IF;
 IF EXISTS(SELECT 1 FROM public.calendario_axe) THEN RAISE EXCEPTION 'Blocked calendar rows leaked'; END IF;
 IF EXISTS(SELECT 1 FROM public.financeiro) THEN RAISE EXCEPTION 'Blocked financial rows leaked'; END IF;
 IF EXISTS(SELECT 1 FROM public.filhos_de_santo) THEN RAISE EXCEPTION 'Blocked member rows leaked'; END IF;
 PERFORM set_config('request.path','/rpc/piloto_qualquer_operacao',true);
 PERFORM set_config('request.method','POST',true);
 BEGIN
  PERFORM public.enforce_live_authenticated_session();
  RAISE EXCEPTION 'Blocked RPC was accepted';
 EXCEPTION WHEN SQLSTATE 'PT403' THEN NULL; END;
 PERFORM set_config('request.path','/subscriptions',true);
 PERFORM set_config('request.method','GET',true);
 PERFORM public.enforce_live_authenticated_session();
END $$;
RESET ROLE;
SELECT json_build_object('blocked_manager_validation','passed','provider_calls',0,'committed_fixture_rows',0);
ROLLBACK;
