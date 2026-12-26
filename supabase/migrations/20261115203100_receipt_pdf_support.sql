begin;
alter table public.mensalidade_comprovante_envios drop constraint mensalidade_comprovante_envios_mime_type_check;
alter table public.mensalidade_comprovante_envios add constraint mensalidade_comprovante_envios_mime_type_check
 check(mime_type in ('image/jpeg','image/png','image/webp','application/pdf'));
update storage.buckets set allowed_mime_types=array['image/jpeg','image/png','image/webp','application/pdf']
where id='mensalidade-comprovantes' and public=false;
create or replace view public.mensalidade_comprovante_lista as
 select id,tenant_id,filho_id,financeiro_id,submitted_by,status,created_at,decided_at,decision_reason,
 analysis_status,analysis,alerts,submitted_value,approved_fields,false as legacy,mime_type
 from public.mensalidade_comprovante_envios
 union all
 select r.id,r.tenant_id,r.filho_id,r.financeiro_id,null::uuid,'aceito'::text,r.created_at,r.accepted_at,null::text,
 'concluida'::text,jsonb_build_object('valor',r.valor,'data',r.data_pagamento,'beneficiario',r.beneficiario_lido,'id_transacao',r.id_transacao_norm),
 '[]'::jsonb,r.valor,null::jsonb,true,null::text
 from public.financeiro_comprovantes r where r.status='aceito' and not exists
 (select 1 from public.mensalidade_comprovante_envios e where e.arquivo_sha256=r.arquivo_sha256 and e.status='aceito');
notify pgrst,'reload schema';
commit;
