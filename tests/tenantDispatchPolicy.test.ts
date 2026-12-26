import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {dispatchDefaults,dispatchIsEnabled,dispatchPreferenceForType,monthlyReminderDay,normalizeDispatchPreferences} from '../lib/tenantDispatchPolicy';
import {tenantDispatchEnabled} from '../api/lib/tenantDispatchPolicy';
import {configureWhatsAppDeliveryTracking} from '../api/lib/whatsappDeliveryTracking';
import {sendMetaCloudTemplate} from '../api/lib/metaCloudSend';
import {triggerSmsFallbackForFailedDelivery} from '../api/lib/comteleSms';

test('each operational message respects its own switch and the house master switch',()=>{
 const cases={dados_acesso:'notifAcesso',aviso_gira:'notifGiras',senha_evento_visitante:'notifGiras',mensalidade_confirmada:'notifFinanceiro',cantina_pendente:'notifCantina',obrigacao_aviso:'notifObrigacoes',transmissao_aviso:'notifComunicados',aniversario:'notifAniversarios',pedido_reza_novo_zelador:'notifReza',loja_cobranca:'notifLoja',biblioteca_aviso:'notifBiblioteca',galeria_aviso:'notifGaleria',receipt_review:'notifComprovantes',billing:'notifAssinatura',billing_pix_code:'notifAssinatura'};
 for(const [type,key] of Object.entries(cases)){
  assert.equal(dispatchPreferenceForType(type),key,type);
  assert.equal(dispatchIsEnabled({...dispatchDefaults,[key]:true},type),true,type);
  assert.equal(dispatchIsEnabled({...dispatchDefaults,[key]:false},type),false,type);
  assert.equal(dispatchIsEnabled({...dispatchDefaults,[key]:true,enviosAtivos:false},type),false,type);
 }
 assert.equal(dispatchIsEnabled({...dispatchDefaults,notifFinanceiro:false},'receipt_review'),false);
 for(const type of ['forgot_password','otp','receipt_review_reply','receipt_review_controls'])assert.equal(dispatchIsEnabled({...dispatchDefaults,enviosAtivos:false},type),true);
});
test('invalid stored preferences do not coerce strings or enable weekly messages',()=>{
 const p=normalizeDispatchPreferences({preferences:{notifAcesso:'false',monthlyBeforePerWeek:99,monthlyAfterPerWeek:'2',monthlyCadenceConfigured:'true',notifCantina:true}});
 assert.equal(p.notifAcesso,true);assert.equal(p.notifCantina,true);assert.equal(p.monthlyBeforePerWeek,0);assert.equal(p.monthlyAfterPerWeek,0);assert.equal(p.monthlyCadenceConfigured,false);
});
test('weekly cadence is due-date relative, bounded, crosses months and supports disabling either period',()=>{
 const due='2026-11-25',slots=[];
 for(let i=-14;i<15;i++){const day=new Date(Date.parse(due+'T12:00Z')+i*86400000).toISOString().slice(0,10);if(monthlyReminderDay(due,day,1,2))slots.push(i);}
 assert.deepEqual(slots,[-14,-7,0,1,4,8,11]);
 assert.equal(monthlyReminderDay('2026-12-01','2026-11-24',1,2),true);
 assert.equal(monthlyReminderDay(due,due,0,2),false);assert.equal(monthlyReminderDay(due,'2026-11-26',1,0),false);
 assert.equal(monthlyReminderDay('invalid',due,1,2),false);
});
function fakeDb(){let prefs:any={notifAcesso:false};let unavailable=false,reads=0;
 const sb:any={from(table:string){const q:any={select(){return q},eq(){return q},insert(){return q},update(){return q},single:async()=>({data:{id:randomUUID()}}),maybeSingle:async()=>{reads++;return{data:{metadata:{preferences:prefs}},error:unavailable?{message:'Database unavailable'}:null}},then(resolve:any){resolve({error:null})}};return q;}};
 return{sb,setPrefs:(v:any)=>prefs=v,fail:()=>unavailable=true,reads:()=>reads};
}
test('dispatch checks the latest database value, and database failure never falls back to allowed',async()=>{
 const d=fakeDb();assert.equal(await tenantDispatchEnabled(d.sb,'tenant','dados_acesso'),false);d.setPrefs({notifAcesso:true});assert.equal(await tenantDispatchEnabled(d.sb,'tenant','dados_acesso'),true);assert.equal(d.reads(),2);d.fail();await assert.rejects(()=>tenantDispatchEnabled(d.sb,'tenant','dados_acesso'));
});
test('Meta and SMS cannot deliver disabled messages; enabling permits an actual mocked provider request',async t=>{
 const d=fakeDb();configureWhatsAppDeliveryTracking(d.sb);const old={WA_META_TOKEN:process.env.WA_META_TOKEN,WA_PHONE_NUMBER_ID:process.env.WA_PHONE_NUMBER_ID};process.env.WA_META_TOKEN='unit';process.env.WA_PHONE_NUMBER_ID='unit';
 t.after(()=>{configureWhatsAppDeliveryTracking(null as any);for(const[k,v]of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;});
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({messages:[{id:'wamid.fixture'}]});});
 await assert.rejects(()=>sendMetaCloudTemplate('5511900000000','dados_acesso','pt_BR',[],{tenantId:'tenant',source:'dados_acesso'}),{code:'WA_DISPATCH_DISABLED'});
 assert.equal((await triggerSmsFallbackForFailedDelivery(d.sb,{tenantId:'tenant',phone:'5511900000000',tipo:'dados_acesso'})).sent,false);assert.equal(calls,0);
 d.setPrefs({notifAcesso:true});assert.equal((await sendMetaCloudTemplate('5511900000000','dados_acesso','pt_BR',[],{tenantId:'tenant',source:'dados_acesso'})).messageId,'wamid.fixture');assert.equal(calls,1);
 d.setPrefs({enviosAtivos:false});await assert.rejects(()=>sendMetaCloudTemplate('5511900000000','aviso_gira','pt_BR',[],{tenantId:'tenant',source:'aviso_gira'}),{code:'WA_DISPATCH_DISABLED'});assert.equal(calls,1);
});
test('Evolution queue checks the current house preference at execution and never contacts a disabled provider',async t=>{
 const d=fakeDb();configureWhatsAppDeliveryTracking(d.sb);t.after(()=>configureWhatsAppDeliveryTracking(null as any));let calls=0;
 t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Unexpected provider call');});
 const {sendEvolutionTextQueued}=await import('../api/lib/evolutionSendQueue');
 await assert.rejects(()=>sendEvolutionTextQueued('unit','5511900000000','Fixture',{tenantId:'tenant',tipo:'dados_acesso',category:'critical',skipSendWindow:true,skipPhoneCooldown:true}),{code:'WA_DISPATCH_DISABLED'});
 assert.equal(d.reads(),1);assert.equal(calls,0);
});
