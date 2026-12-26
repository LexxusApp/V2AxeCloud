import type {SupabaseClient} from '@supabase/supabase-js';
import {nightModeState} from '../../lib/nightMode.js';
import {runNightReplay,type NightJob} from './nightOutbound.js';
import {tenantDispatchEnabled} from './tenantDispatchPolicy.js';
import {waitTenantSendSlot} from './whatsappTenantPacer.js';
import {sendGiraOnce,GIRA_DELIVERY_DUPLICATE} from './giraDeliveryDedup.js';
import {memberPhoneIdentity} from '../../lib/memberPhone.js';
import {isMonthlyCollectionMessage} from './memberMonthlyExemption.js';
type Sender=(job:NightJob)=>Promise<any>;
const extraSenders=new Map<string,Sender>();
export function registerNightSender(kind:string,sender:Sender){extraSenders.set(kind,sender);}
async function stillRelevant(sb:SupabaseClient,job:NightJob){
 if(job.tenant_id){
  const house=await sb.from('perfil_lider').select('id,is_blocked,deleted_at').eq('id',job.tenant_id).maybeSingle();
  if(house.error)throw house.error;if(!house.data||house.data.is_blocked||house.data.deleted_at)return false;
  if(!await tenantDispatchEnabled(sb,job.tenant_id,String(job.tracking?.metadata?.tipo||job.source)))return false;
  if(job.source==='membro_autocadastro_zelador'){
   const memberId=job.tracking?.metadata?.registrationMemberId;
   if(!memberId)return false;
   const [owner,member]=await Promise.all([
    sb.rpc('receipt_whatsapp_owner',{p_owner:job.tenant_id}),
    sb.from('filhos_de_santo').select('id,status,tenant_id,lider_id').eq('id',memberId).eq('tenant_id',job.tenant_id).eq('lider_id',job.tenant_id).maybeSingle(),
   ]);
   if(owner.error||member.error)throw owner.error||member.error;
   if(owner.data?.actor!==job.tenant_id||owner.data?.phone!==job.recipient||!member.data||member.data.status!=='Ativo')return false;
  }
  if(job.source.startsWith('receipt_review')){
   const owner=await sb.rpc('receipt_whatsapp_owner',{p_owner:job.tenant_id});
   if(owner.error)throw owner.error;if(!owner.data||String(owner.data.phone)!==job.recipient)return false;
  }
 }
 const memberId=job.tracking?.metadata?.filhoId;
 if(memberId){const member=await sb.from('filhos_de_santo').select('tenant_id,lider_id,status,whatsapp_phone,mensalidade_isento').eq('id',memberId).maybeSingle();
  if(member.error)throw member.error;if(!member.data||!['Ativo','Pendente'].includes(member.data.status||'Ativo')||![member.data.tenant_id,member.data.lider_id].includes(job.tenant_id))return false;
  if(isMonthlyCollectionMessage(job.source)&&member.data.mensalidade_isento===true)return false;
  if(job.kind!=='push'&&memberPhoneIdentity(member.data.whatsapp_phone)!==job.recipient)return false;
 }
 const eventId=job.tracking?.metadata?.eventId;
 if(eventId){const event=await sb.from('calendario_axe').select('id,data,titulo,hora,tenant_id,lider_id').eq('id',eventId).maybeSingle();
  if(event.error)throw event.error;const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date());
  if(!event.data||String(event.data.data).slice(0,10)<today||![event.data.tenant_id,event.data.lider_id].includes(job.tenant_id))return false;
  if(job.kind==='meta_template'||job.kind==='evolution_template'){
   const {buildAvisoGiraComponents,resolveQuandoGiraLabel}=await import('./whatsappMetaCloud.js');
   const eventDate=String(event.data.data).slice(0,10);
   const name=job.payload.components?.find((c:any)=>c.type==='body')?.parameters?.[0]?.text||'Membro';
   const house=await sb.from('perfil_lider').select('nome_terreiro').eq('id',job.tenant_id).maybeSingle();
   job.payload.components=buildAvisoGiraComponents({nome_evento:event.data.titulo,data_evento:eventDate.split('-').reverse().join('/'),data_evento_ymd:eventDate,hora_evento:event.data.hora,quando_gira:resolveQuandoGiraLabel(eventDate)},name,house.data?.nome_terreiro,job.payload.templateName);
  }
 }
 const financialId=job.tracking?.metadata?.financeiroId;
 if(financialId){const row=await sb.from('financeiro').select('status,tenant_id').eq('id',financialId).maybeSingle();if(row.error)throw row.error;if(!row.data||row.data.tenant_id!==job.tenant_id||row.data.status!=='pendente')return false;}
 if(job.source==='billing'&&job.tenant_id&&job.tracking?.metadata?.expiresAt){
  const subscription=await sb.from('subscriptions').select('expires_at,status').eq('id',job.tenant_id).maybeSingle();
  if(subscription.error)throw subscription.error;
  if(!subscription.data||String(subscription.data.expires_at||'').slice(0,10)!==job.tracking.metadata.expiresAt||['cancelled','canceled'].includes(subscription.data.status))return false;
 }
 return true;
}
async function replay(sb:SupabaseClient,job:NightJob){
 const p=job.payload,t={...job.tracking,idempotencyKey:'night-outbound:'+job.id};
 if(job.kind==='meta_template')return (await import('./metaCloudSend.js')).sendMetaCloudTemplate(job.recipient,p.templateName,p.language,p.components,t);
 if(job.kind==='meta_text')return (await import('./metaCloudSend.js')).sendMetaCloudText(job.recipient,p.text,t);
 if(job.kind==='evolution_template')return (await import('./evolutionSendQueue.js')).sendEvolutionTemplateQueued(p.instanceName,job.recipient,p.templateName,p.language,p.components,{...t,tipo:job.source,sb});
 if(job.kind==='evolution_text')return (await import('./evolutionSendQueue.js')).sendEvolutionTextQueued(p.instanceName,job.recipient,p.text,{...t,tipo:job.source,sb});
 if(job.kind==='sms'){const out=await (await import('./comteleSms.js')).sendComteleSms({phone:job.recipient,...p});if(!out.success)throw Error('SMS não confirmado');return {...out,messageId:out.requestId};}
 if(job.kind==='receipt_controls'||job.kind==='receipt_media'){
  const id=job.kind==='receipt_controls'?await(await import('./receiptWhatsAppControls.js')).sendReceiptWhatsAppControls(sb,job.recipient,{...p.input,inboundId:'night:'+job.id})
   :await(await import('./receiptWhatsAppMedia.js')).sendReceiptWhatsAppMedia(sb,job.recipient,p.path,p.mime,p.caption);
  return id.startsWith('night_')?{queued:true,nightQueueId:id.slice(6)}:{messageId:id};
 }
 const sender=extraSenders.get(job.kind);if(!sender)throw Error('Deferred transport unavailable');return sender(job);
}
export async function drainNightOutbound(sb:SupabaseClient,send:Sender=job=>replay(sb,job),options:{max?:number;budgetMs?:number}={}){
 const started=Date.now();let sent=0,cancelled=0,uncertain=0;
 if(nightModeState().active)return{sent,cancelled,uncertain};
 for(let index=0;index<(options.max||40)&&Date.now()-started<(options.budgetMs||220000);index++){
  if(nightModeState().active)break;
  const claimed=await sb.rpc('claim_night_outbound');if(claimed.error)throw Error('Night queue reservation unavailable');const job=claimed.data as NightJob|null;if(!job)break;
  let status='unknown',external:string|null=null,providerStarted=false;
  try{
   if(!await stillRelevant(sb,job)){status='cancelled';cancelled++;}
   else{
    await waitTenantSendSlot(job.tenant_id||undefined,job.source);
    const deliver=()=>{providerStarted=true;return send(job);};
    const result=await runNightReplay(job.id,()=>job.source==='aviso_gira'&&['meta_template','evolution_template'].includes(job.kind)
     ?sendGiraOnce(sb,{tenantId:job.tenant_id||undefined,eventId:job.tracking?.metadata?.eventId,phone:job.recipient,memberId:job.tracking?.metadata?.filhoId},deliver):deliver());
    if(result?.queued)status=result.nightQueueId===job.id?'pending':'cancelled';
    else{external=result?.messageId||result?.requestId||(job.kind==='push'?'push-complete':null);status=external?'sent':'unknown';if(external)sent++;else uncertain++;}
   }
  }catch(error){if((error as any)?.code===GIRA_DELIVERY_DUPLICATE){status='cancelled';cancelled++;}else{const http=Number((error as any)?.httpStatus);status=!providerStarted?'pending':http>=400&&http<500?'failed':'unknown';uncertain++;}}
  const finished=await sb.rpc('finish_night_outbound',{p_id:job.id,p_attempt:job.attempt_id,p_status:status,p_external_id:external});
  if(finished.error)throw Error('Night queue outcome unavailable; sending stopped to avoid duplicate attempts');
  if(job.source==='receipt_review'&&job.tracking?.metadata?.receiptTicketId){
   const patched=await sb.from('mensalidade_comprovante_wa').update(status==='sent'?{status:'accepted',message_id:external,recipient_phone:job.recipient,sent_at:new Date().toISOString(),last_error:null}:{status:status==='cancelled'?'skipped':status==='failed'?'failed':'unknown',last_error:status==='pending'?'Aguardando liberação do modo noturno':'Envio noturno não confirmado'})
    .eq('id',job.tracking.metadata.receiptTicketId).eq('tenant_id',job.tenant_id);
   if(patched.error)console.warn('[NIGHT QUEUE] Aviso de comprovante exige conferência no histórico.');
  }
  if(status==='sent'&&external)await sb.from('whatsapp_logs').update({status:'sent',external_id:external}).eq('external_id','night_'+job.id);
 }
 return{sent,cancelled,uncertain};
}
