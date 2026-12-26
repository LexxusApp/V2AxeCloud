BEGIN;
ALTER TABLE public.filhos_de_santo ADD COLUMN IF NOT EXISTS mensalidade_isento boolean NOT NULL DEFAULT false;
ALTER TABLE public.filhos_de_santo ADD COLUMN IF NOT EXISTS mensalidade_reativada_em date;
COMMENT ON COLUMN public.filhos_de_santo.mensalidade_isento IS 'Definido pela gestão: impede novas mensalidades e lembretes, preservando lançamentos anteriores.';
COMMENT ON COLUMN public.filhos_de_santo.mensalidade_reativada_em IS 'Data local da última reativação, mantida pelo servidor para não gerar débitos do período de isenção.';

CREATE OR REPLACE FUNCTION public.member_monthly_preference_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE changed boolean; actor uuid:=auth.uid(); tenant uuid:=coalesce(new.tenant_id,new.lider_id);
BEGIN
 changed:=CASE WHEN tg_op='INSERT' THEN new.mensalidade_isento ELSE new.mensalidade_isento IS DISTINCT FROM old.mensalidade_isento END;
 IF changed AND coalesce(auth.role(),'')<>'service_role' AND NOT (coalesce(auth.role(),'')='' AND session_user='postgres') THEN
  IF NOT (axecloud_private.auth_is_global_admin()
    OR tenant IN (SELECT axecloud_private.auth_lider_tenant_ids())
    OR (public.piloto_tem_permissao(tenant,actor,'members','gerenciar') AND new.user_id IS DISTINCT FROM actor)) THEN
   RAISE EXCEPTION 'A isenção de mensalidade deve ser definida pela gestão da casa.' USING errcode='42501';
  END IF;
 END IF;
 IF tg_op='INSERT' THEN new.mensalidade_reativada_em:=NULL;
 ELSIF old.mensalidade_isento AND NOT new.mensalidade_isento THEN
  new.mensalidade_reativada_em:=(statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date;
 ELSE new.mensalidade_reativada_em:=old.mensalidade_reativada_em;
 END IF;
 IF changed THEN
  INSERT INTO public.access_logs(event_type,user_id,tenant_id,target_type,target_id,description,metadata)
  VALUES('member.monthly_exemption_changed',actor,tenant,'filho_de_santo',new.id::text,
   CASE WHEN new.mensalidade_isento THEN 'Membro isento de mensalidade' ELSE 'Mensalidade do membro reativada' END,
   jsonb_build_object('exempt',new.mensalidade_isento,'previousExempt',CASE WHEN tg_op='UPDATE' THEN old.mensalidade_isento ELSE false END,'reactivatedOn',new.mensalidade_reativada_em));
 END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION public.member_monthly_preference_guard() FROM public,anon,authenticated;
CREATE TRIGGER member_monthly_preference BEFORE INSERT OR UPDATE ON public.filhos_de_santo
 FOR EACH ROW EXECUTE FUNCTION public.member_monthly_preference_guard();

-- Covers cron, API, legacy clients and concurrent generation. It never changes paid/history rows.
CREATE OR REPLACE FUNCTION public.member_monthly_charge_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE member_id uuid; exempt boolean; reactivated date;
BEGIN
 IF new.categoria IS DISTINCT FROM 'Mensalidade' OR lower(coalesce(new.status,'')) IN ('pago','paid','confirmado','cancelado','excluido','rejeitado') THEN RETURN new; END IF;
 member_id:=coalesce(new.filho_id,substring(coalesce(new.descricao,'') FROM '(?i)ID:([0-9a-f-]{36})')::uuid);
 IF member_id IS NULL THEN RETURN new; END IF;
 SELECT f.mensalidade_isento,f.mensalidade_reativada_em INTO exempt,reactivated
 FROM public.filhos_de_santo f WHERE f.id=member_id FOR SHARE;
 IF exempt THEN RAISE EXCEPTION 'Membro isento de mensalidade. Ative a mensalidade no perfil antes de gerar uma nova cobrança.' USING errcode='23514'; END IF;
 IF reactivated IS NOT NULL AND NOT coalesce(new.lancamento_manual,false) AND coalesce(new.data_vencimento,new.data)::date<reactivated THEN
  RAISE EXCEPTION 'A cobrança automática não pode incluir o período de isenção.' USING errcode='23514';
 END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION public.member_monthly_charge_guard() FROM public,anon,authenticated;
CREATE TRIGGER member_monthly_charge BEFORE INSERT ON public.financeiro FOR EACH ROW EXECUTE FUNCTION public.member_monthly_charge_guard();
NOTIFY pgrst,'reload schema';
COMMIT;
