import type {SupabaseClient} from '@supabase/supabase-js';
import {normalizeDispatchPreferences,dispatchIsEnabled,dispatchPreferenceForType} from '../../lib/tenantDispatchPolicy.js';
export async function tenantDispatchEnabled(sb:SupabaseClient,tenantId:string|undefined|null,tipo:string):Promise<boolean>{
 if(!tenantId||!dispatchPreferenceForType(tipo))return true;
 const {data,error}=await sb.from('whatsapp_config').select('metadata').eq('tenant_id',tenantId).maybeSingle();
 if(error)throw Error('Não foi possível conferir as preferências dos disparos. Nenhuma mensagem foi enviada.');
 return dispatchIsEnabled(normalizeDispatchPreferences(data?.metadata),tipo);
}
export async function assertTenantDispatchAllowed(sb:SupabaseClient,tenantId:string|undefined|null,tipo:string):Promise<void>{
 if(!await tenantDispatchEnabled(sb,tenantId,tipo))throw Object.assign(Error('Os disparos deste módulo estão desativados pela zeladoria.'),{code:'WA_DISPATCH_DISABLED',statusCode:409});
}
