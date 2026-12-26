-- Read-only release gate for the private Radar write boundary.
do $$begin
 if has_table_privilege('anon','public.piloto_radar_perfis','SELECT') or has_table_privilege('anon','public.piloto_radar_perfis','UPDATE') or has_table_privilege('authenticated','public.piloto_radar_perfis','UPDATE') or has_table_privilege('authenticated','public.piloto_radar_perfis','INSERT') or has_table_privilege('authenticated','public.piloto_radar_perfis','DELETE') or has_table_privilege('authenticated','public.piloto_radar_perfis','TRUNCATE') then raise exception 'Radar direct-write boundary failed';end if;
 if not has_function_privilege('authenticated','public.piloto_radar_salvar(uuid,jsonb,bigint)','EXECUTE') or has_function_privilege('anon','public.piloto_radar_ler(uuid)','EXECUTE') then raise exception 'Radar RPC boundary failed';end if;
end $$;
