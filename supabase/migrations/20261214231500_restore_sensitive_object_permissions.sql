-- Restore least privilege on objects whose live ACLs drifted from the
-- original security migrations. Preserve the current definitions and rows.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='10s';
ALTER VIEW public.mensalidade_comprovante_lista SET (security_invoker=true);
REVOKE ALL ON public.mensalidade_comprovante_lista FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.mensalidade_comprovante_lista TO service_role;
REVOKE ALL ON FUNCTION public.processar_checkout(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.find_filhos_for_login(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.find_filhos_for_login(text,text) TO service_role;
DO $$ BEGIN
 IF has_table_privilege('anon','public.mensalidade_comprovante_lista','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('authenticated','public.mensalidade_comprovante_lista','SELECT,INSERT,UPDATE,DELETE')
 OR NOT has_table_privilege('service_role','public.mensalidade_comprovante_lista','SELECT')
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.mensalidade_comprovante_lista'::regclass AND 'security_invoker=true'=ANY(reloptions))
 OR has_function_privilege('anon','public.processar_checkout(uuid,uuid,text,jsonb)','EXECUTE')
 OR has_function_privilege('authenticated','public.processar_checkout(uuid,uuid,text,jsonb)','EXECUTE')
 OR has_function_privilege('service_role','public.processar_checkout(uuid,uuid,text,jsonb)','EXECUTE')
 OR has_function_privilege('anon','public.find_filhos_for_login(text,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.find_filhos_for_login(text,text)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.find_filhos_for_login(text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'Sensitive object ACL contract not restored'; END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
