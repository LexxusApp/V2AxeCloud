begin;
set local lock_timeout='3s';
set local statement_timeout='45s';
do $$
declare definition text;needle text:='if n.message_id is not null and n.message_id is distinct from p_context then';
begin
 definition:=pg_get_functiondef('public.receipt_whatsapp_action(uuid,text,text,text,text)'::regprocedure);
 if strpos(definition,needle)=0 then raise exception 'Revisar validação de contexto antes de migrar';end if;
 definition:=replace(definition,needle,$new$if n.message_id is not null and n.message_id is distinct from p_context and not exists(
  select 1 from public.whatsapp_deliveries d where d.external_id=p_context
   and d.source='receipt_review_controls' and d.source_id=n.envio_id::text
   and d.tenant_id=n.tenant_id and d.recipient_phone=n.recipient_phone
   and d.metadata->>'ticketId'=n.id::text and d.status in ('accepted','sent','delivered','read')
 ) then$new$);
 needle:=$old$'status','file','storage_path',e.storage_path,'mime_type',e.mime_type$old$;
 if strpos(definition,needle)=0 then raise exception 'Revisar estado da consulta antes de migrar';end if;
 definition:=replace(definition,needle,$new$'status','file','storage_path',e.storage_path,'mime_type',e.mime_type,
  'can_approve',e.status='em_analise' and coalesce(f.status,'') not in ('pago','paid') and n.created_at>=now()-interval '30 days'$new$);
 execute definition;
end $$;
notify pgrst,'reload schema';
commit;
