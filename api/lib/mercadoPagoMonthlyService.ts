import type {SupabaseClient} from '@supabase/supabase-js';
import {randomUUID} from 'node:crypto';
import {mpConfig,mpDecrypt,mpEncrypt,mpRequest} from './mercadoPagoClient.js';
import {isMercadoPagoPilot} from '../../lib/mercadoPagoMonthly.js';

export async function mpConnection(sb:SupabaseClient,tenant:string) {
  if(!isMercadoPagoPilot(tenant))throw Error('Integração indisponível para esta casa.');
  const {data,error}=await sb.from('mp_monthly_connections').select('*').eq('tenant_id',tenant).maybeSingle();
  if(error)throw error;return data;
}
export async function mpSellerToken(sb:SupabaseClient,tenant:string):Promise<string> {
  const connection=await mpConnection(sb,tenant);
  if(!connection)throw Error('Conecte a conta de recebimento.');
  const credentials=mpDecrypt(connection.credentials,tenant);
  if(Date.parse(connection.expires_at)>Date.now()+120000)return credentials.access_token;
  const lock=randomUUID();
  const {data:claimed,error}=await sb.from('mp_monthly_connections').update({refresh_lock:lock,refresh_until:new Date(Date.now()+60000).toISOString()})
    .eq('tenant_id',tenant).or(`refresh_until.is.null,refresh_until.lt.${new Date().toISOString()}`).select('tenant_id').maybeSingle();
  if(error)throw error;
  if(!claimed)throw Error('A conexão está sendo renovada. Tente novamente em instantes.');
  try {
    const cfg=mpConfig();
    const renewed=await mpRequest('/oauth/token',undefined,{client_id:cfg.clientId,client_secret:cfg.clientSecret,grant_type:'refresh_token',refresh_token:credentials.refresh_token});
    if(!renewed.access_token||!renewed.refresh_token||String(renewed.user_id)!==connection.collector_id||!Number.isFinite(renewed.expires_in))throw Error('Reconecte sua conta Mercado Pago.');
    const saved=await sb.from('mp_monthly_connections').update({credentials:mpEncrypt(renewed,tenant),expires_at:new Date(Date.now()+renewed.expires_in*1000).toISOString(),refresh_lock:null,refresh_until:null})
      .eq('tenant_id',tenant).eq('refresh_lock',lock);
    if(saved.error)throw saved.error;
    return renewed.access_token;
  }catch(error){await sb.from('mp_monthly_connections').update({refresh_lock:null,refresh_until:null}).eq('tenant_id',tenant).eq('refresh_lock',lock);throw error;}
}
export function assertMpPayment(payment:any,attempt:any) {
  if(!/^\d+$/.test(String(payment.id))||String(payment.collector_id)!==attempt.collector_id||payment.currency_id!=='BRL'
    ||payment.external_reference!==`axe-monthly:${attempt.id}`||Math.round(Number(payment.transaction_amount)*100)!==attempt.amount_cents
    ||Number(payment.transaction_amount)<=0||!Number.isFinite(Number(payment.transaction_amount))
    ||Math.round(Number(payment.transaction_amount)*100)/100!==Number(payment.transaction_amount))throw Error('O pagamento diverge da mensalidade.');
  if(payment.application_id&&String(payment.application_id)!==mpConfig().clientId)throw Error('Aplicação recebedora divergente.');
  if(attempt.method==='pix'&&payment.payment_method_id!=='pix'||attempt.method==='card'&&payment.payment_type_id!=='credit_card')throw Error('Forma de pagamento divergente.');
}
export async function syncMpPayment(sb:SupabaseClient,payment:any,attempt:any) {
  assertMpPayment(payment,attempt);
  const {data,error}=await sb.rpc('sync_mp_monthly',{
    p_id:attempt.id,p_provider:String(payment.id),p_collector:String(payment.collector_id),p_amount:Math.round(Number(payment.transaction_amount)*100),
    p_currency:payment.currency_id,p_status:payment.status,p_paid_at:payment.date_approved||null,p_updated_at:payment.date_last_updated,
    p_refunded:Math.round(Number(payment.transaction_amount_refunded||0)*100)
  });
  if(error)throw error;
  const transaction=payment.point_of_interaction?.transaction_data;
  let challenge:any=null;
  if(attempt.method==='card'&&data.status==='pending'&&payment.status_detail==='pending_challenge'&&payment.three_ds_info){
    const url=new URL(payment.three_ds_info.external_resource_url);
    if(url.protocol!=='https:'||url.username||url.password||typeof payment.three_ds_info.creq!=='string')throw Error('Autenticação bancária inválida.');
    challenge={externalResourceURL:url.toString(),creq:payment.three_ds_info.creq};
  }
  const challengeUpdate=await sb.from('mp_monthly_payments').update({challenge}).eq('id',attempt.id);
  if(challengeUpdate.error)throw challengeUpdate.error;
  data.challenge=challenge;
  // Do not persist payer details or provider payloads containing personal/card data.
  if(attempt.method==='pix'&&transaction?.qr_code) {
    const update=await sb.from('mp_monthly_payments').update({pix_code:String(transaction.qr_code),
      pix_image:/^[A-Za-z0-9+/=]+$/.test(transaction.qr_code_base64||'')?transaction.qr_code_base64:null,
      expires_at:payment.date_of_expiration||null}).eq('id',attempt.id);
    if(update.error)throw update.error;
    return {...data,pix_code:transaction.qr_code,pix_image:transaction.qr_code_base64,expires_at:payment.date_of_expiration};
  }
  return data;
}
export async function reconcileMpAttempt(sb:SupabaseClient,attempt:any) {
  const token=await mpSellerToken(sb,attempt.tenant_id);
  if(attempt.provider_id)return syncMpPayment(sb,await mpRequest(`/v1/payments/${attempt.provider_id}`,token),attempt);
  const found=await mpRequest(`/v1/payments/search?external_reference=${encodeURIComponent(`axe-monthly:${attempt.id}`)}`,token);
  if(!Array.isArray(found.results))throw Error('Consulta de pagamento inválida.');
  if(found.results.length>1)throw Error('Mais de um pagamento encontrado; conciliação necessária.');
  if(found.results[0])return syncMpPayment(sb,await mpRequest(`/v1/payments/${found.results[0].id}`,token),attempt);
  return attempt;
}
export function publicMpAttempt(attempt:any) {
  return {id:attempt.id,status:attempt.status,amount:attempt.amount_cents/100,method:attempt.method,
    confirmed:attempt.status==='approved'&&attempt.settled===true&&!attempt.needs_review,needsReview:attempt.needs_review===true,
    pixCode:attempt.pix_code||null,pixImage:attempt.pix_image||null,expiresAt:attempt.expires_at||null,
    ...(attempt.method==='card'&&attempt.status==='pending'&&attempt.challenge?{providerId:attempt.provider_id,challenge:attempt.challenge}:{})};
}
