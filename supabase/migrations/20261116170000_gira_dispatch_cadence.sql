begin;
set local lock_timeout='3s';
set local statement_timeout='45s';
create or replace function public.piloto_disparos_estado(p_meta jsonb) returns jsonb language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare defaults jsonb:='{"enviosAtivos":true,"notifAcesso":true,"notifGiras":true,"notifFinanceiro":true,"notifCantina":false,"notifObrigacoes":false,"notifComunicados":true,"notifReza":true,"notifAniversarios":true,"notifLoja":true,"notifBiblioteca":true,"notifGaleria":true,"notifComprovantes":true,"notifAssinatura":true,"giraCadenceConfigured":false,"giraBeforeDays":0,"monthlyCadenceConfigured":false,"monthlyBeforePerWeek":0,"monthlyAfterPerWeek":0}';result jsonb;item record;v_value jsonb;
begin
 result:=defaults;
 for item in select key,value from jsonb_each(defaults) loop
  v_value:=p_meta->'preferences'->item.key;
  if jsonb_typeof(item.value)='boolean' and jsonb_typeof(v_value)='boolean' then result:=jsonb_set(result,array[item.key],v_value);
  elsif jsonb_typeof(item.value)='number' and jsonb_typeof(v_value)='number' and v_value::text ~ '^[0-3]$' then result:=jsonb_set(result,array[item.key],v_value);end if;
 end loop;
 return result;
end $$;
commit;
