import {randomUUID} from 'node:crypto';
import type {SupabaseClient} from '@supabase/supabase-js';

export const GIRA_DELIVERY_DUPLICATE = 'GIRA_DELIVERY_DUPLICATE';
const unavailable=()=>Object.assign(Error('Não foi possível reservar este aviso de gira com segurança. Nenhuma mensagem foi enviada.'),{code:'GIRA_DEDUP_UNAVAILABLE',statusCode:503});
type Target={tenantId?:string;eventId?:string;phone:string;memberId?:string|null};

/** The database reserves before contacting either provider. Unknown outcomes stay reserved. */
export async function sendGiraOnce<T extends {messageId?:string}>(sb:SupabaseClient|undefined,target:Target,send:()=>Promise<T>):Promise<T> {
  if(!sb)throw unavailable();
  const attempt=randomUUID();
  const reservation=await sb.rpc('claim_gira_whatsapp_recipient',{
    p_tenant:target.tenantId||null,p_event:target.eventId||null,
    p_phone:target.phone,p_member:target.memberId||null,p_attempt:attempt,
  });
  if(reservation.error||typeof reservation.data?.claimed!=='boolean')throw unavailable();
  if(!reservation.data.claimed)throw Object.assign(Error('Este aviso de gira já foi enviado ou está em processamento para este número hoje.'),{code:GIRA_DELIVERY_DUPLICATE,statusCode:409});
  // Completion is conditional on the attempt token, so an older request cannot finalize a retry.
  const finish=async(status:string,messageId?:string)=>{
    try{const result=await sb.rpc('finish_gira_whatsapp_recipient',{p_attempt:attempt,p_status:status,p_external_id:messageId||null});
      if(result.error)console.warn('[GIRA DEDUP] Resultado não persistido; a reserva continua bloqueando repetições.');
    }catch{console.warn('[GIRA DEDUP] Resultado não persistido; a reserva continua bloqueando repetições.');}
  };
  try {
    const result=await send();
    await finish((result as any).queued?'rejected':result.messageId?'accepted':'unknown',result.messageId);
    return result;
  }catch(error){
    const status=Number((error as any)?.httpStatus);
    // An explicit HTTP rejection can be retried. Timeouts, 5xx and lost responses cannot.
    const knownUnsent=/^(WA_DISPATCH_DISABLED|WA_QUOTA_[A-Z_]+|WA_CAMPAIGN_[A-Z_]+|WA_SEND_WINDOW_CLOSED)$/.test(String((error as any)?.code||''));
    const rejected=(status>=400&&status<500&&status!==408)||knownUnsent;
    await finish(rejected?'rejected':'unknown');
    throw error;
  }
}
