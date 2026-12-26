-- Writes must pass through the validating, revision-controlled SECURITY DEFINER RPCs.
begin;
revoke insert, update, delete, truncate, references, trigger on public.piloto_radar_perfis from anon, authenticated;
revoke select on public.piloto_radar_perfis from anon;
revoke execute on function public.piloto_radar_ler(uuid) from public, anon;
revoke execute on function public.piloto_radar_salvar(uuid,jsonb,bigint) from public, anon;
grant execute on function public.piloto_radar_ler(uuid) to authenticated, service_role;
grant execute on function public.piloto_radar_salvar(uuid,jsonb,bigint) to authenticated, service_role;
commit;
