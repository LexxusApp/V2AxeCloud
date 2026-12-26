import type {SupabaseClient} from '@supabase/supabase-js';
import {efiPixGetCob,resolveEfiPixEnv,type EfiPixChargeResult} from './efiPixApi.js';
import {normalizeBillingCycle,type BillingCycle} from './plansCatalog.js';
import {recordPaymentEvent,paymentEventKey} from './paymentEvents.js';

/** Persist the mapping before the QR code or WhatsApp message reaches the payer. */
export async function persistEfiSubscriptionCharge(sb:SupabaseClient,input:{tenantId:string;charge:EfiPixChargeResult;amountCents:number;billingCycle:BillingCycle;source:string}) {
 const {tenantId,charge,amountCents,billingCycle,source}=input;
 if(!/^[a-zA-Z0-9]{26,35}$/.test(charge.txid))throw Error('Referência Pix inválida.');
 const event=await recordPaymentEvent(sb,{provider:'efi_pix',externalId:paymentEventKey([charge.txid,'created']),tenantId,eventType:'pix_created',status:'pending',paymentMethod:'pix',amountCents,billingCycle,chargeId:charge.txid,message:'Pix de assinatura gerado pelo WhatsApp.',metadata:{source,providerStatus:charge.status,expirationSeconds:(charge.raw as any)?.calendario?.expiracao}});
 if(!event.recorded)throw Error('Não foi possível registrar a cobrança Pix.');
 const {error}=await sb.from('subscriptions').update({efi_pix_txid:charge.txid,efi_charge_id:`pix:${charge.txid}`,payment_provider:'efi_pix',pending_billing_cycle:billingCycle,updated_at:new Date().toISOString()}).eq('id',tenantId);
 if(error)throw Error('Não foi possível associar a cobrança à assinatura.');
}

/** A callback is a signal; identity, value and transfer must come from the bank. */
export async function confirmEfiPixSubscriptionPayment(sb:SupabaseClient,txid:string,options:{expectedTenantId?:string;source:string;verifyBank?:(txid:string)=>ReturnType<typeof efiPixGetCob>}) {
 if(!/^[a-zA-Z0-9]{26,35}$/.test(txid))throw Error('Referência Pix inválida.');
 const env=resolveEfiPixEnv();if(!options.verifyBank&&!env)throw Error('Verificação bancária indisponível.');
 const cob=await(options.verifyBank?options.verifyBank(txid):efiPixGetCob(env!,txid));
 if(!cob.paid)return {paid:false,replayed:false,status:cob.status};
 const raw=cob.raw as any,transfers=Array.isArray(raw?.pix)?raw.pix:[];
 const refs=(Array.isArray(raw?.infoAdicionais)?raw.infoAdicionais:[]).filter((r:any)=>r.nome==='tenant_id');
 const tenantId=String(refs[0]?.valor||'');
 if(raw?.txid!==txid||refs.length!==1||!/^[a-f0-9-]{36}$/i.test(tenantId)||transfers.length!==1)throw Error('Vínculo bancário da cobrança inválido.');
 if(options.expectedTenantId&&options.expectedTenantId!==tenantId)throw Error('Cobrança não pertence a esta conta.');
 const transfer=transfers[0],value=Number(transfer.valor),original=Number(raw?.valor?.original),amountCents=Math.round(value*100);
 if(!Number.isFinite(value)||value<=0||Math.abs(value*100-amountCents)>0.00001||value!==original||transfer.txid&&transfer.txid!==txid||!String(transfer.endToEndId||'').match(/^E[A-Za-z0-9]{20,40}$/)||!Number.isFinite(Date.parse(transfer.horario))||Date.parse(transfer.horario)>Date.now()+300000||(transfer.devolucoes||[]).length)throw Error('Transferência bancária não confirmada integralmente.');
 const member=await sb.from('payment_webhook_events').select('id').eq('provider','efi_pix_mensalidade').eq('charge_id',txid).limit(1).maybeSingle();
 if(member.error)throw member.error;if(member.data)throw Error('Esta cobrança pertence ao financeiro de um membro.');
 const event=await sb.from('payment_webhook_events').select('tenant_id,billing_cycle,amount_cents').eq('provider','efi_pix').eq('charge_id',txid).eq('event_type','pix_created').limit(1).maybeSingle();
 if(event.error)throw event.error;
 // Recover old WhatsApp charges using server-written metadata and product description.
 if(event.data?event.data.tenant_id!==tenantId||event.data.amount_cents!==amountCents:!/^Ax[eé]Cloud\s*(?:Premium|—\s*Reativa)/i.test(String(raw.solicitacaoPagador||'')))throw Error('Cobrança de assinatura não identificada.');
 const subscription=await sb.from('subscriptions').select('billing_cycle,pending_billing_cycle').eq('id',tenantId).maybeSingle();
 if(subscription.error)throw subscription.error;if(!subscription.data)throw Error('Assinatura não localizada.');
 const billingCycle=normalizeBillingCycle(event.data?.billing_cycle||subscription.data.pending_billing_cycle||subscription.data.billing_cycle);
 const {data,error}=await sb.rpc('apply_efi_pix_subscription_payment',{p_tenant:tenantId,p_txid:txid,p_amount_cents:amountCents,p_paid_at:transfer.horario,p_e2e:transfer.endToEndId,p_billing_cycle:billingCycle,p_source:options.source});
 if(error)throw error;if(!data?.id)throw Error('Confirmação da assinatura não persistida.');
 return {paid:true,status:cob.status,tenantId,amountCents,billingCycle,replayed:!!data.replayed,expiresAt:data.expires_at};
}
