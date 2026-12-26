-- Read-only deploy gate. Does not inspect customer data or change grants.
do $check$
declare table_name text; role_name text; routine text;
begin
 foreach table_name in array array['financeiro','mensalidade_comprovante_envios','mensalidade_comprovante_eventos','financeiro_comprovantes','payment_webhook_events'] loop
  if not exists(select 1 from pg_class where oid=to_regclass('public.'||table_name) and relrowsecurity) then
   raise exception 'RLS financeiro ausente em %',table_name;
  end if;
 end loop;
 foreach table_name in array array['mensalidade_comprovante_envios','mensalidade_comprovante_eventos','financeiro_comprovantes','payment_webhook_events','financeiro_revisoes','piloto_financeiro_acoes'] loop
  foreach role_name in array array['anon','authenticated'] loop
   if has_table_privilege(role_name,'public.'||table_name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'Permissão direta indevida de % em %',role_name,table_name;
   end if;
  end loop;
 end loop;
 if has_table_privilege('anon','public.financeiro','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  or has_table_privilege('authenticated','public.financeiro','TRUNCATE,REFERENCES,TRIGGER') then
  raise exception 'Permissões financeiras excedem o acesso do aplicativo';
 end if;
 foreach routine in array array[
  'public.registrar_lancamento_manual(uuid,uuid,uuid,jsonb)',
  'public.registrar_envio_comprovante(uuid,uuid,uuid,uuid,uuid,text,text,text,integer)',
  'public.decidir_envio_comprovante(uuid,uuid,text,jsonb)',
  'public.confirmar_mensalidade_efi(uuid,text,numeric,timestamptz,text)',
  'public.confirmar_mensalidade_woovi(uuid,text,numeric,timestamptz,text)'
 ] loop
  if has_function_privilege('anon',routine,'EXECUTE') or has_function_privilege('authenticated',routine,'EXECUTE')
    or not has_function_privilege('service_role',routine,'EXECUTE') then
   raise exception 'RPC financeira privada com permissões incorretas: %',routine;
  end if;
 end loop;
end $check$;
select 'financial_security_verified' as result;
