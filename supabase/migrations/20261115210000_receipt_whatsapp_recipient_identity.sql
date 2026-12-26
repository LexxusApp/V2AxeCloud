-- Bind authorization to both the registered contact and Meta's confirmed WA ID.
-- No suffix matching or speculative insertion/removal of Brazilian phone digits.
begin;
alter table public.mensalidade_comprovante_wa add column registered_phone text;
update public.mensalidade_comprovante_wa set registered_phone=recipient_phone;
update public.mensalidade_comprovante_wa n set recipient_phone=d.response_payload#>>'{meta,contacts,0,wa_id}'
from public.whatsapp_deliveries d
where n.message_id=d.external_id and d.source='receipt_review'
 and d.response_payload#>>'{meta,contacts,0,wa_id}' ~ '^55[0-9]{10,11}$'
 and regexp_replace(d.response_payload#>>'{meta,contacts,0,input}','[^0-9]','','g')=n.registered_phone;
do $$
declare definition text;needle text:='owner->>''phone'' is distinct from p_phone';
begin
 definition:=pg_get_functiondef('public.receipt_whatsapp_action(uuid,text,text,text,text)'::regprocedure);
 if strpos(definition,needle)=0 then raise exception 'Revisar identificação do WhatsApp antes de migrar';end if;
 execute replace(definition,needle,'owner->>''phone'' is distinct from coalesce(n.registered_phone,n.recipient_phone)');
end $$;
notify pgrst,'reload schema';
commit;
