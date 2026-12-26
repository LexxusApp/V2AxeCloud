import type {SupabaseClient} from '@supabase/supabase-js';
import {beginWhatsAppDelivery,acceptWhatsAppDelivery,failWhatsAppDelivery} from './whatsappDeliveryTracking.js';
import {deferNightOutbound} from './nightOutbound.js';

type Controls={ticket:string;receipt:string;tenant:string;inboundId:string;name:string;competencia:string;canApprove:boolean};
/** Fresh reply buttons for this receipt only; a consumed button never blocks the next step. */
export async function sendReceiptWhatsAppControls(_sb:SupabaseClient,to:string,input:Controls):Promise<string>{
 const deferred=await deferNightOutbound({kind:'receipt_controls',recipient:to,payload:{input},source:'receipt_review_controls',tracking:{tenantId:input.tenant,idempotencyKey:'receipt-controls:'+input.inboundId}},_sb);
 if(deferred)return 'night_'+deferred.nightQueueId;
 const token=String(process.env.WA_META_TOKEN||process.env.META_WHATSAPP_ACCESS_TOKEN||'').trim();
 const phone=String(process.env.WA_PHONE_NUMBER_ID||process.env.META_WHATSAPP_PHONE_NUMBER_ID||'').trim();
 const version=String(process.env.WA_BUSINESS_VERSION||process.env.META_WHATSAPP_API_VERSION||'v21.0').trim();
 if(!token||!phone)throw Error('Meta não configurada');
 const text=`Mensalidade de ${input.name} · ${input.competencia}.\n`+(input.canApprove?'Depois de conferir o comprovante e o crédito na conta, confirme o recebimento integral em Dar baixa.':'Você pode consultar o comprovante novamente. Nenhuma nova baixa será feita.');
 const buttons=[{type:'reply',reply:{id:`acrec:view:${input.ticket}`,title:'Ver comprovante'}},...(input.canApprove?[{type:'reply',reply:{id:`acrec:approve:${input.ticket}`,title:'Dar baixa'}}]:[])];
 const body={messaging_product:'whatsapp',to,type:'interactive',interactive:{type:'button',body:{text:text.slice(0,1024)},footer:{text:'Use os botões desta nova mensagem'},action:{buttons}}};
 const tracked=await beginWhatsAppDelivery({tenantId:input.tenant,recipientPhone:to,source:'receipt_review_controls',sourceId:input.receipt,messageKind:'text',idempotencyKey:'receipt-controls:'+input.inboundId,metadata:{ticketId:input.ticket},requestPayload:body});
 if(!tracked)throw Error('Não foi possível vincular os botões ao comprovante');
 if(tracked.duplicate){if(tracked.externalId)return tracked.externalId;throw Error('Envio anterior ainda não confirmado');}
 const finalDeferred=await deferNightOutbound({kind:'receipt_controls',recipient:to,payload:{input},source:'receipt_review_controls',tracking:{tenantId:input.tenant,idempotencyKey:'receipt-controls:'+input.inboundId}},_sb);
 if(finalDeferred)return 'night_'+finalDeferred.nightQueueId;
 const response=await fetch(`https://graph.facebook.com/${version}/${phone}/messages`,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20_000)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.messages?.[0]?.id){await failWhatsAppDelivery(tracked.id,Error('Meta não confirmou os botões'),{httpStatus:response.status});throw Error('Meta não confirmou os botões');}
  const id=String(data.messages[0].id);await acceptWhatsAppDelivery(tracked.id,id,{httpStatus:response.status,meta:data});return id;
}
