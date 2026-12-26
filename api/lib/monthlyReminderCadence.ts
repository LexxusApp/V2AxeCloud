import { normalizeBrWhatsAppMsisdn } from '../../src/lib/whatsappPhone.js';
import type {SupabaseClient} from '@supabase/supabase-js';
import {normalizeDispatchPreferences,dispatchIsEnabled,monthlyReminderDay} from '../../lib/tenantDispatchPolicy.js';
import {monthlyAmountOnDate} from '../../lib/manualFinance.js';
import {logAndSendWhatsApp,resolveTerreiroWhatsAppContext} from './whatsappSendCore.js';
import {resolveLeaderId} from './tenantAccess.js';
import {filterActiveTenantIds} from './activeTenantScope.js';
import {withoutReceiptReviews} from './receiptReviewReminders.js';
export async function runConfiguredMonthlyReminders(sb:SupabaseClient,now=new Date()){
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);let sent=0,skipped=0,errors=0;
 if(today.endsWith('-01'))return {sent,skipped,errors};
 const {data:configs,error}=await sb.from('whatsapp_config').select('tenant_id,metadata,templates');if(error)throw error;
 const active=new Set(await filterActiveTenantIds(sb,(configs||[]).map(c=>c.tenant_id)));
 const excluded=new Set(String(process.env.WA_MENSALIDADE_SKIP_TENANT_IDS||'').split(/[,\s]+/).filter(Boolean));
 for(const config of configs||[]){
  const tenant=String(config.tenant_id),prefs=normalizeDispatchPreferences(config.metadata);
  if(!active.has(tenant)||excluded.has(tenant)||!prefs.monthlyCadenceConfigured||!dispatchIsEnabled(prefs,'mensalidade_pendente')||(!prefs.monthlyBeforePerWeek&&!prefs.monthlyAfterPerWeek))continue;
  try{
   const leader=await resolveLeaderId(sb,tenant),ctx=await resolveTerreiroWhatsAppContext(sb,leader,tenant);
   let rows:any[]=[];for(let from=0;;from+=500){const page=await sb.from('financeiro').select('id,filho_id,valor,status,data,data_vencimento,mensalidade_multa,descricao').or(`tenant_id.eq.${tenant},lider_id.eq.${leader}`).eq('categoria','Mensalidade').eq('tipo','entrada').in('status',['pendente','pending','atrasado','overdue']).order('id').range(from,from+499);if(page.error)throw page.error;rows.push(...(page.data||[]));if((page.data||[]).length<500)break;}
   rows=(await withoutReceiptReviews(sb,rows)).sort((a,b)=>String(a.data_vencimento||a.data).localeCompare(String(b.data_vencimento||b.data)));let batch=0;
   for(const row of rows){
    const due=String(row.data_vencimento||row.data||'').slice(0,10);if(!monthlyReminderDay(due,today,prefs.monthlyBeforePerWeek,prefs.monthlyAfterPerWeek))continue;
    const childId=row.filho_id||String(row.descricao||'').match(/ID:([0-9a-f-]{36})/i)?.[1];if(!childId){skipped++;continue;}
    const child=await sb.from('filhos_de_santo').select('id,nome,whatsapp_phone,status,tenant_id,lider_id,mensalidade_isento').eq('id',childId).maybeSingle();if(child.error)throw child.error;
    if(!child.data||child.data.mensalidade_isento===true||!['ativo','active'].includes(String(child.data.status||'').toLowerCase())||!child.data.whatsapp_phone||![tenant,leader].includes(String(child.data.tenant_id||child.data.lider_id))){skipped++;continue;}
    const prior=await sb.from('whatsapp_logs').select('id',{head:true,count:'exact'}).eq('tenant_id',tenant).eq('filho_id',childId).like('tipo','mensalidade%').gte('created_at',today+'T00:00:00-03:00').not('status','in','(failed,error,cancelled)');if(prior.error)throw prior.error;if(prior.count){skipped++;continue;}
    const since=new Date(Date.parse(today+'T12:00:00Z')-6*86400000).toISOString().slice(0,10),weeklyType=today>due?'mensalidade_pendente':'mensalidade_disponivel',weeklyLimit=today>due?prefs.monthlyAfterPerWeek:prefs.monthlyBeforePerWeek;
    const weekly=await sb.from('whatsapp_logs').select('id',{head:true,count:'exact'}).eq('tenant_id',tenant).eq('filho_id',childId).eq('tipo',weeklyType).gte('created_at',since+'T00:00:00-03:00').not('status','in','(failed,error,cancelled)');if(weekly.error)throw weekly.error;if((weekly.count||0)>=weeklyLimit){skipped++;continue;}
    if(batch>=30){skipped++;continue;}
    const latest=await sb.from('financeiro').select('id,status,valor,data,data_vencimento,mensalidade_multa').eq('id',row.id).single();if(latest.error)throw latest.error;
    if(String(latest.data.data_vencimento||latest.data.data).slice(0,10)!==due||!['pendente','pending','atrasado','overdue'].includes(latest.data.status)||!(await withoutReceiptReviews(sb,[latest.data])).length){skipped++;continue;}
    const amount=monthlyAmountOnDate(Number(latest.data.valor),due,latest.data.mensalidade_multa,today);if(!Number.isFinite(amount)||amount<=0){skipped++;continue;}
    const phone=normalizeBrWhatsAppMsisdn(String(child.data.whatsapp_phone));const tipo=today>due?'mensalidade_pendente':'mensalidade_disponivel';
    const vars={nome_filho:child.data.nome,nome_terreiro:ctx.nomeTerreiro,valor:amount.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}),valor_mensalidade:amount.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}),mes_ano:due.slice(5,7)+'/'+due.slice(0,4),competencia:due.slice(5,7)+'/'+due.slice(0,4),data_vencimento:due.split('-').reverse().join('/'),__dispatchKey:'monthly-cadence:'+childId+':'+today};
    await logAndSendWhatsApp(sb,{tenantId:tenant,filhoId:childId,tipo,phone,message:`Mensalidade ${vars.competencia} de ${child.data.nome}: R$ ${vars.valor}. Vencimento ${vars.data_vencimento}.`,nomeMembro:child.data.nome,nomeTerreiro:ctx.nomeTerreiro,idTerreiro:ctx.idTerreiro,variables:vars});sent++;batch++;
   }
  }catch(error){if((error as any)?.code==='WA_DISPATCH_DISABLED'){skipped++;continue;}errors++;console.error('[monthly-cadence] rodada não concluída',{tenant});}
 }
 return {sent,skipped,errors};
}
