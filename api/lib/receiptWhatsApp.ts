import {tenantDispatchEnabled} from './tenantDispatchPolicy.js';
import {sendReceiptWhatsAppControls} from './receiptWhatsAppControls.js';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {MetaInboundMessage} from './adminWhatsAppInbox.js';
import {normalizeInboxPhone} from './adminWhatsAppInbox.js';
import {isMetaCloudDirectConfigured,sendMetaCloudTemplate,sendMetaCloudText} from './metaCloudSend.js';
import {sendReceiptWhatsAppMedia} from './receiptWhatsAppMedia.js';
import {notifyMensalidadeConfirmadaWhatsApp} from './mensalidadeWhatsAppNotify.js';
import {monthlyAmountOnDate} from '../../lib/manualFinance.js';

export const RECEIPT_WHATSAPP_TEMPLATE='axecloud_comprovante_mensalidade_zelador_v1';
const date=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const money=(n:number)=>n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const month=(v:string)=>/^\d{4}-\d{2}/.test(v)?v.slice(5,7)+'/'+v.slice(0,4):v;
const safe=(s:unknown)=>String(s||'').replace(/[\r\n\t]+/g,' ').trim().slice(0,100);

export {receiptWhatsAppButton} from './receiptWhatsAppButton.js';
import {receiptWhatsAppButton} from './receiptWhatsAppButton.js';

export async function dispatchReceiptWhatsApp(sb:SupabaseClient,envioId?:string):Promise<boolean>{
  if(!isMetaCloudDirectConfigured()||!String(process.env.WA_META_APP_SECRET||process.env.META_APP_SECRET||'').trim())return false;
  const claim=await sb.rpc('receipt_whatsapp_claim',{p_envio:envioId||null});
  if(claim.error)throw claim.error;const item=claim.data;if(!item)return false;
  const patch=async(data:Record<string,unknown>)=>{const r=await sb.from('mensalidade_comprovante_wa').update(data).eq('id',item.id);if(r.error)throw r.error;};
  let attempted=false;
  try{
    if(!await tenantDispatchEnabled(sb,item.tenant_id,'receipt_review')){await patch({status:'skipped',last_error:'Disparos de comprovantes desativados pela zeladoria'});return true;}
    const [receipt,owner]=await Promise.all([
      sb.from('mensalidade_comprovante_envios').select('id,tenant_id,filho_id,financeiro_id,status').eq('id',item.envio_id).maybeSingle(),
      sb.rpc('receipt_whatsapp_owner',{p_owner:item.tenant_id}),
    ]);
    if(receipt.error||owner.error)throw receipt.error||owner.error;
    if(!receipt.data||receipt.data.status!=='em_analise'){await patch({status:'skipped',last_error:'Comprovante já decidido'});return true;}
    if(!owner.data){await patch({status:'skipped',last_error:'Cadastre o WhatsApp privado do zelador para receber os avisos'});return true;}
    const r=receipt.data;
    if(r.tenant_id!==item.tenant_id||owner.data.actor!==item.tenant_id)throw Error('Vínculo do aviso inválido');
    const [child,finance,house]=await Promise.all([
      sb.from('filhos_de_santo').select('nome').eq('id',r.filho_id).maybeSingle(),
      sb.from('financeiro').select('valor,data,data_vencimento,mensalidade_multa').eq('id',r.financeiro_id).maybeSingle(),
      sb.from('perfil_lider').select('nome_terreiro').eq('id',r.tenant_id).maybeSingle(),
    ]);
    if(child.error||finance.error||house.error||!finance.data)throw Error('Dados da mensalidade indisponíveis');
    const amount=monthlyAmountOnDate(Number(finance.data.valor),finance.data.data_vencimento,finance.data.mensalidade_multa,date());
    if(!Number.isFinite(amount)||amount<=0)throw Error('Valor da mensalidade inválido');
    await patch({registered_phone:owner.data.phone,recipient_phone:owner.data.phone,actor_id:owner.data.actor,expected_value:amount});
    const components:any[]=[{type:'body',parameters:[safe(child.data?.nome||'Membro'),month(String(finance.data.data_vencimento||finance.data.data||'')),safe(house.data?.nome_terreiro||'sua casa'),money(amount)].map(text=>({type:'text',text}))},
      ...(['view','approve'] as const).map((action,index)=>({type:'button',sub_type:'quick_reply',index:String(index),parameters:[{type:'payload',payload:`acrec:${action}:${item.id}`}]}))];
    attempted=true;
    const sent=await sendMetaCloudTemplate(owner.data.phone,RECEIPT_WHATSAPP_TEMPLATE,'pt_BR',components,{
      source:'receipt_review',sourceId:r.id,tenantId:r.tenant_id,requestedBy:owner.data.actor,
      idempotencyKey:'receipt-review:'+item.id+':'+item.attempts,metadata:{receiptId:r.id,financeiroId:r.financeiro_id,receiptTicketId:item.id},
    });
    if((sent as any).queued){await patch({status:'unknown',last_error:'Aguardando liberação do modo noturno',next_attempt_at:(sent as any).scheduledAt});return true;}
    if(!sent.messageId)throw Error('A Meta não confirmou o aviso');
    const recipient=sent.recipientWaId||owner.data.phone;
    if(!/^55[0-9]{10,11}$/.test(recipient))throw Error('Destinatário do aviso não confirmado');
    await patch({status:'accepted',recipient_phone:recipient,message_id:sent.messageId,sent_at:new Date().toISOString(),last_error:null});
    return true;
  }catch(error:any){
    if(error?.code==="WA_DISPATCH_DISABLED"){await patch({status:"skipped",last_error:"Disparos desativados pela zeladoria antes do envio"});return true;}
    // A provider refusal is safe to retry. A lost response is not proof it failed.
    const definite=!attempted||(Number(error?.httpStatus)>=400&&Number(error?.httpStatus)<500);
    await patch({status:definite&&item.attempts<5?'queued':definite?'failed':'unknown',
      next_attempt_at:new Date(Date.now()+Math.min(60,2**item.attempts)*60_000).toISOString(),
      last_error:attempted?'Aviso não confirmado; confira o registro de entrega':'Não foi possível preparar o aviso'});
    console.error('[receipt-whatsapp] aviso não confirmado',{envioId:item.envio_id,uncertain:!definite});
    return true;
  }
}

export async function retryFailedReceiptWhatsApp(sb:SupabaseClient,messageId:string):Promise<void>{
  const delivery=await sb.from('whatsapp_deliveries').select('status').eq('external_id',messageId).maybeSingle();
  if(delivery.error||delivery.data?.status!=='failed')return;
  const row=await sb.from('mensalidade_comprovante_wa').select('id,attempts').eq('message_id',messageId).eq('status','accepted').maybeSingle();
  if(row.error)throw row.error;if(!row.data)return;
  const result=await sb.from('mensalidade_comprovante_wa').update({status:row.data.attempts<5?'queued':'failed',
    next_attempt_at:new Date(Date.now()+2*60_000).toISOString(),last_error:'A Meta confirmou falha na entrega do aviso'})
    .eq('id',row.data.id).eq('status','accepted').eq('message_id',messageId);
  if(result.error)throw result.error;
}

let running=false;let started=false;
export function startReceiptWhatsAppWorker(sb:SupabaseClient):void{
  if(started)return;started=true;
  const tick=async()=>{if(running)return;running=true;try{for(let i=0;i<10;i++)if(!await dispatchReceiptWhatsApp(sb))break;}catch{console.error('[receipt-whatsapp] fila temporariamente indisponível');}finally{running=false;}};
  const timer=setInterval(()=>void tick(),30_000);timer.unref();void tick();
}

type InboundDeps={sendControls?:typeof sendReceiptWhatsAppControls;sendFile?:typeof sendReceiptWhatsAppMedia;sendText?:typeof sendMetaCloudText;notifyMember?:typeof notifyMensalidadeConfirmadaWhatsApp};
export async function handleReceiptWhatsAppInbound(sb:SupabaseClient,msg:MetaInboundMessage,deps:InboundDeps={}):Promise<{handled:boolean}>{
  const button=receiptWhatsAppButton(msg.raw);
  if(!button)return {handled:false};
  const sendText=deps.sendText||sendMetaCloudText;
  const respond=async(text:string)=>{try{await sendText(normalizeInboxPhone(msg.from),text,{source:'receipt_review_reply',sourceId:button.id,idempotencyKey:'receipt-reply:'+msg.externalId});}catch{console.error('[receipt-whatsapp] resposta não confirmada');}};
  try{
    const {data:r,error}=await sb.rpc('receipt_whatsapp_action',{p_ticket:button.id,p_phone:normalizeInboxPhone(msg.from),p_message:msg.externalId,
      p_action:button.action,p_context:String((msg.raw.context as any)?.id||'')||null});
    if(error)throw error;if(!r)throw Error('Decisão não confirmada');
    if(r.replayed&&r.status==='file')return {handled:true};
    if(r.status==='file'){
      try{await (deps.sendFile||sendReceiptWhatsAppMedia)(sb,normalizeInboxPhone(msg.from),r.storage_path,r.mime_type,`Comprovante de ${safe(r.nome)} · mensalidade ${month(r.competencia)}. Confira o crédito na conta antes de dar baixa.`);}
      catch{await respond('Não consegui enviar o arquivo agora. Toque novamente em Ver comprovante para tentar de novo ou consulte o Financeiro do AxéCloud.');}
    }else if(r.status==='paid'){
      await respond(`Baixa confirmada: mensalidade ${month(r.competencia)} de ${safe(r.nome)}, no valor de ${money(Number(r.valor))}. O pagamento já aparece no AxéCloud.`);
      try{if(!r.replayed)await (deps.notifyMember||notifyMensalidadeConfirmadaWhatsApp)(sb,{tenantId:r.tenant_id,zeladorId:r.tenant_id,filhoId:r.filho_id,nome:r.nome,valor:Number(r.valor),competencia:r.competencia});}catch{console.error('[receipt-whatsapp] aviso complementar ao membro não confirmado');}
    }else await respond(r.status==='already_paid'?'Esta mensalidade já está paga. Nenhuma nova baixa foi feita.':r.status==='amount_changed'?'O valor da mensalidade mudou desde este aviso. Confira o comprovante e o valor atualizado no Financeiro do AxéCloud antes de dar baixa.':r.status==='expired'?'Este aviso venceu. Confira a mensalidade no Financeiro do AxéCloud.':'Este comprovante já foi decidido. Consulte o histórico no Financeiro do AxéCloud.');
    if(!r.replayed&&['file','paid','already_paid'].includes(r.status)){
      try{await (deps.sendControls||sendReceiptWhatsAppControls)(sb,normalizeInboxPhone(msg.from),{ticket:button.id,receipt:r.id,tenant:r.tenant_id,inboundId:msg.externalId,name:safe(r.nome),competencia:month(r.competencia),canApprove:r.status==='file'&&r.can_approve===true});}
      catch{console.error('[receipt-whatsapp] novos botões não confirmados');}
    }

  }catch(error:any){
    const text=error?.code==='42501'?'Este botão só pode ser usado pelo WhatsApp atual do zelador da casa, na mensagem original.':error?.code==='23505'?'A mensalidade foi alterada ou já recebeu uma decisão. Confira o histórico no AxéCloud.':'Não consegui confirmar esta ação agora. Confira a mensalidade no AxéCloud antes de tentar novamente.';
    try{await respond(text);}catch{console.error('[receipt-whatsapp] resposta não confirmada');}
  }
  return {handled:true};
}
