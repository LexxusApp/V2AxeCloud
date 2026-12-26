import {supabase} from '../../../src/lib/supabase';
import {previewSession} from './session';
import {readValue,refreshResource} from './runtime';
import {checked} from './helpers';
import type {MonthlyCharge} from '../billing';

export async function cancelMonthlyCharge(charge:MonthlyCharge,reason:string,requestId:string) {
 const row=(readValue<any[]>('financeRows')||[]).find(row=>row.id===charge.id);
 if(!row)throw Error('Atualize a lista antes de remover esta mensalidade.');
 const fields=['status','valor','descricao','filho_id','data','data_vencimento','data_pagamento','mensalidade_multa','lancamento_manual'];
 const before=Object.fromEntries(fields.map(key=>[key,row[key]??null]));
 const result:any=await checked(supabase.rpc('piloto_cancelar_mensalidade',{
  p_tenant:previewSession().tenantId,p_financeiro:charge.id,p_request:requestId,p_antes:before,p_motivo:reason.trim(),
 }));
 if(result.id!==charge.id||result.status!=='cancelado')throw Error('O servidor não confirmou a remoção. Atualize a lista antes de repetir.');
 await refreshResource('finance');
}
