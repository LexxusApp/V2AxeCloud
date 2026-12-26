-- Radar profile fields may be saved independently; keep format and security validation.
begin;
set local lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.piloto_radar_validar(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare field_name text;lim integer;r jsonb;host text;seen text[]:='{}';schedule_key text;media jsonb;
begin
 if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>50000 then raise exception 'Perfil inválido' using errcode='22023';end if;
 if exists(select 1 from jsonb_object_keys(p) as t(obj_key) where not(obj_key=any(array['publicName','tradition','description','instructions','address','number','noNumber','complement','neighborhood','cep','city','uf','phone','servicePhone','mapsUrl','latitude','longitude','showAddress','socials','schedules','cover','portrait','gallery','coverPosition','published']))) then raise exception 'Campo desconhecido' using errcode='22023';end if;
 for field_name,lim in select v.field_name,v.field_limit from (values('publicName',180),('tradition',80),('description',2000),('instructions',1500),('address',300),('number',30),('complement',120),('neighborhood',120),('cep',9),('city',120),('uf',2),('phone',20),('servicePhone',20),('mapsUrl',2000),('latitude',24),('longitude',24)) v(field_name,field_limit) loop
  if jsonb_typeof(p->field_name) is distinct from 'string' or length(p->>field_name)>lim then raise exception 'Campo inválido: %',field_name using errcode='22023';end if;
 end loop;
 foreach field_name in array array['published','showAddress','noNumber'] loop
  if jsonb_typeof(p->field_name) is distinct from 'boolean' then raise exception 'Visibilidade inválida' using errcode='22023';end if;
 end loop;
 if (p->>'uf'<>'' and p->>'uf' not in ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'))
 or (p->>'tradition'<>'' and p->>'tradition' not in ('Umbanda','Candomblé','Jurema','Mista','Outra','umbanda','candomble','jurema','mista','outra'))
 or p->>'coverPosition' is null or p->>'coverPosition' not in ('top','center','bottom') then raise exception 'Identidade inválida' using errcode='22023';end if;
 if p->>'cep'<>'' and p->>'cep' !~ '^[0-9]{5}-?[0-9]{3}$' then raise exception 'CEP inválido' using errcode='22023';end if;
 foreach field_name in array array['phone','servicePhone'] loop
  if p->>field_name<>'' and regexp_replace(p->>field_name,'[^0-9]','','g') !~ '^([0-9]{10,11}|55[0-9]{10,11})$' then raise exception 'Telefone inválido' using errcode='22023';end if;
 end loop;
 if ((p->>'latitude')='')<>((p->>'longitude')='') then raise exception 'Coordenadas incompletas' using errcode='22023';end if;
 foreach field_name in array array['latitude','longitude'] loop
  if p->>field_name<>'' then
   if p->>field_name !~ '^-?[0-9]{1,3}(\.[0-9]{1,8})?$' then raise exception 'Coordenada inválida' using errcode='22023';end if;
   if abs((p->>field_name)::numeric)>(case when field_name='latitude' then 90 else 180 end) then raise exception 'Coordenada inválida' using errcode='22023';end if;
  end if;
 end loop;
 if p->>'mapsUrl'<>'' and (not public.piloto_radar_https(p->>'mapsUrl') or p->>'mapsUrl' !~ '^https://(maps[.]app[.]goo[.]gl|maps[.]google[.]com)([/?#]|$)|^https://([A-Za-z0-9-]+[.])*google[.]com/maps|^https://goo[.]gl/maps') then raise exception 'Maps inválido' using errcode='22023';end if;
 if jsonb_typeof(p->'socials') is distinct from 'array' or jsonb_array_length(p->'socials')>5 then raise exception 'Redes inválidas' using errcode='22023';end if;
 for r in select value from jsonb_array_elements(p->'socials') loop
  field_name:=r->>'network';host:=lower(substring(r->>'url' from '^https://([^/:?#]+)'));
  if jsonb_typeof(r) is distinct from 'object' or exists(select 1 from jsonb_object_keys(r) t(f) where f not in ('id','network','url')) then raise exception 'Rede inválida' using errcode='22023';end if;
  if jsonb_typeof(r->'id') is distinct from 'string' or length(r->>'id') not between 1 and 80 or field_name is null or field_name not in ('instagram','facebook','tiktok','youtube','website') or field_name=any(seen) or not public.piloto_radar_https(r->>'url')
  or (field_name='instagram' and host !~ '(^|[.])instagram[.]com$') or (field_name='facebook' and host !~ '(^|[.])(facebook|fb)[.]com$')
  or (field_name='tiktok' and host !~ '(^|[.])tiktok[.]com$') or (field_name='youtube' and host !~ '(^|[.])(youtube[.]com|youtu[.]be)$') then raise exception 'Rede inválida ou repetida' using errcode='22023';end if;
  seen:=array_append(seen,field_name);
 end loop;
 if jsonb_typeof(p->'schedules') is distinct from 'array' or jsonb_array_length(p->'schedules')>14 then raise exception 'Horários inválidos' using errcode='22023';end if;
 seen:='{}';
 for r in select value from jsonb_array_elements(p->'schedules') loop
  if jsonb_typeof(r) is distinct from 'object' or exists(select 1 from jsonb_object_keys(r) t(f) where f not in ('id','day','start','end','title','enabled')) then raise exception 'Horário inválido' using errcode='22023';end if;
  if jsonb_typeof(r->'id') is distinct from 'string' or length(r->>'id') not between 1 and 80 or jsonb_typeof(r->'day') is distinct from 'number' or r->>'day' !~ '^[0-6]$'
  or coalesce(r->>'start','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or jsonb_typeof(r->'end') is distinct from 'string'
  or (r->>'end'<>'' and r->>'end' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
  or jsonb_typeof(r->'enabled') is distinct from 'boolean' or jsonb_typeof(r->'title') is distinct from 'string' or length(trim(r->>'title')) not between 3 and 80 then raise exception 'Horário inválido' using errcode='22023';end if;
  schedule_key:=(r->>'day')||'-'||(r->>'start');if schedule_key=any(seen) then raise exception 'Horário repetido' using errcode='22023';end if;seen:=array_append(seen,schedule_key);
 end loop;
 if jsonb_typeof(p->'gallery') is distinct from 'array' or jsonb_array_length(p->'gallery')>6 then raise exception 'Galeria inválida' using errcode='22023';end if;
 if p->'cover' is null or p->'portrait' is null then raise exception 'Imagens inválidas' using errcode='22023';end if;
 for media in select value from jsonb_array_elements(jsonb_build_array(p->'cover',p->'portrait')||(p->'gallery')) loop
  if media='null'::jsonb then continue;end if;
  if jsonb_typeof(media) is distinct from 'object' or exists(select 1 from jsonb_object_keys(media) t(f) where f not in ('id','source','caption','illustrative')) then raise exception 'Imagem inválida' using errcode='22023';end if;
  if not public.piloto_radar_https(media->>'source') or jsonb_typeof(media->'id') is distinct from 'string' or length(media->>'id') not between 1 and 80
  or jsonb_typeof(media->'caption') is distinct from 'string' or length(media->>'caption')>500 or jsonb_typeof(media->'illustrative') is distinct from 'boolean' then raise exception 'Imagem inválida' using errcode='22023';end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(p->'gallery') m where m='null'::jsonb)
 or (select count(*)<>count(distinct m->>'id') from jsonb_array_elements(p->'gallery') m) then raise exception 'Galeria inválida ou repetida' using errcode='22023';end if;
end $function$;


notify pgrst,'reload schema';
commit;
