-- An unspecified Radar tradition stays optional in the legacy directory projection.
begin;
set local lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.piloto_radar_projetar_legado()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare p jsonb;visible boolean;insta text;
begin
 if tg_op='UPDATE' and old.claimed_by_tenant_id is not null
  and new.claimed_by_tenant_id is distinct from old.claimed_by_tenant_id
  and exists(select 1 from public.piloto_radar_perfis where tenant_id=old.claimed_by_tenant_id) then
  raise exception 'Revise o vínculo do Radar antes de transferir o perfil' using errcode='42501';
 end if;
 if new.claimed_by_tenant_id is null then return new;end if;
 select profile into p from public.piloto_radar_perfis where tenant_id=new.claimed_by_tenant_id;
 if not found then return new;end if;
 visible:=(p->>'showAddress')::boolean and (p->>'published')::boolean;
 new.nome:=p->>'publicName';new.cidade:=p->>'city';new.estado:=p->>'uf';
 new.cidade_slug:=trim(both '-' from regexp_replace(translate(lower(p->>'city'),'áàâãäéèêëíìîïóòôõöúùûüç','aaaaaeeeeiiiiooooouuuuc'),'[^a-z0-9]+','-','g'));
 new.endereco:=case when visible then concat_ws(', ',nullif(p->>'address',''),case when (p->>'noNumber')::boolean then 's/n' else nullif(p->>'number','') end,nullif(p->>'complement',''),nullif(p->>'neighborhood',''),nullif(p->>'cep','')) else null end;
 new.bairro:=case when visible then nullif(p->>'neighborhood','') else null end;new.bairro_slug:=null;
 new.cep:=case when visible then nullif(replace(p->>'cep','-',''),'') else null end;
 new.latitude:=case when visible then nullif(p->>'latitude','')::double precision else null end;
 new.longitude:=case when visible then nullif(p->>'longitude','')::double precision else null end;
 new.link_maps:=case when visible and new.id=(select id from public.terreiros_diretorio where claimed_by_tenant_id=new.claimed_by_tenant_id order by id limit 1) then nullif(p->>'mapsUrl','') else null end;
 new.coordinate_source:=null;new.telefone:=nullif(p->>'phone','');new.whatsapp_atendimento:=nullif(p->>'servicePhone','');
 select r->>'url' into insta from jsonb_array_elements(p->'socials') r where r->>'network'='instagram';new.instagram_url:=insta;
 new.owner_photo_url:=p->'portrait'->>'source';new.foto_url:=new.owner_photo_url;new.cover_photo_url:=p->'cover'->>'source';
 select coalesce(jsonb_agg(r->>'source'),'[]'::jsonb) into new.gallery_photo_urls from jsonb_array_elements(p->'gallery') r;
 new.descricao_publica:=p->>'description';new.orientacoes_visita:=p->>'instructions';
 new.tradicao:=case p->>'tradition' when 'Candomblé' then 'candomble' else nullif(lower(p->>'tradition'),'') end;
 new.publicacao_status:=case when (p->>'published')::boolean then 'publicado' else 'oculto' end;
 select coalesce(jsonb_agg(jsonb_build_object('diaSemana',r->'day','horario',r->>'start','titulo',r->>'title')),'[]'::jsonb)
 into new.gira_horarios from jsonb_array_elements(p->'schedules') r where (r->>'enabled')::boolean;
 return new;
end $function$;

commit;
