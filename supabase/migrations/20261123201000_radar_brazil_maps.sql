begin;
set local lock_timeout='5s';
do $migration$
declare definition text;
begin
 select pg_get_functiondef('public.piloto_radar_validar(jsonb)'::regprocedure) into definition;
 if position('google[.]com/maps' in definition)=0 then raise exception 'Unexpected Radar Maps validator';end if;
 definition:=replace(definition,'google[.]com/maps','google[.]com([.]br)?/maps');
 execute definition;
end $migration$;
commit;
