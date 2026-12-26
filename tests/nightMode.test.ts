import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {nightModeState,essentialNightMessage} from '../lib/nightMode';
import {deferNightOutbound,configureNightOutbound,nightOperationMiddleware,setNightActor} from '../api/lib/nightOutbound';

test('night boundaries are fixed in Brasília, with exact 08h resumption across months and years',()=>{
 for(const [instant,active,next]of [
  ['2026-12-15T00:59:59Z',false,null],['2026-12-15T01:00:00Z',true,'2026-12-15T11:00:00.000Z'],
  ['2026-12-15T10:59:59Z',true,'2026-12-15T11:00:00.000Z'],['2026-12-15T11:00:00Z',false,null],
  ['2027-01-01T01:00:00Z',true,'2027-01-01T11:00:00.000Z']
 ]as const){const state=nightModeState(new Date(instant));assert.equal(state.active,active);assert.equal(state.nextDispatchAt,next);}
 for(const source of ['dados_acesso','forgot_password','member_password_recovery','registration_otp','register_otp','member_registration_otp','care_consulente_otp'])assert.equal(essentialNightMessage(source),true,source);
 for(const source of ['aviso_gira','billing','senha_evento_visitante','receipt_review_controls','aniversario','broadcast','push'])assert.equal(essentialNightMessage(source),false,source);
 assert.equal(essentialNightMessage('', 'conta_membro_aviso_zelador_axc'),false);
});

test('night queue SQL: durable dedup, one worker, no uncertain retries, permission boundaries and stale claims',async()=>{
 const db=new PGlite();try{
  await db.exec('create role anon;create role authenticated;create role service_role;');
  const sql=readFileSync('supabase/migrations/20261215190000_global_night_outbound.sql','utf8');await db.exec(sql);await db.exec(sql);
  const check=await db.query<any>("select night_dispatch_active('2026-12-15T01:00Z') active,night_dispatch_active('2026-12-15T11:00Z') daylight,night_next_dispatch('2026-12-15T01:00Z') next");
  assert.equal(check.rows[0].active,true);assert.equal(check.rows[0].daylight,false);assert.equal(new Date(check.rows[0].next).toISOString(),'2026-12-15T11:00:00.000Z');
  const fingerprint=createHash('sha256').update('same-job').digest('hex'),tenant=randomUUID(),op=randomUUID();
  const enqueue=()=>db.query<any>(`select enqueue_night_outbound($1,'meta_template','5511999999999',$2,'aviso_gira','{"templateName":"aviso_gira"}','{}',$3,$2) result`,[fingerprint,tenant,op]);
  const results=await Promise.all(Array.from({length:20},enqueue));assert.equal(new Set(results.map(r=>r.rows[0].result.id)).size,1);
  assert.equal((await db.query('select * from night_outbound_queue')).rows.length,1);
  await db.exec('set role authenticated');await assert.rejects(()=>enqueue(),/permission denied/);await assert.rejects(()=>db.query('select payload from night_outbound_queue'),/permission denied/);await db.exec('reset role');
  // A test-only replacement freezes the worker's DB clock in daytime; policy itself was checked above.
  await db.exec("create or replace function night_dispatch_active(p_at timestamptz default statement_timestamp()) returns boolean language sql as 'select false';update night_outbound_queue set available_at=now()-interval '1 minute';");
  const claims=await Promise.all(Array.from({length:10},()=>db.query<any>('select claim_night_outbound() result')));
  const won=claims.map(r=>r.rows[0].result).filter(Boolean);assert.equal(won.length,1);
  const job=won[0];assert.equal((await db.query<any>("select finish_night_outbound($1,$2,'unknown',null) result",[job.id,job.attempt_id])).rows[0].result,true);
  assert.equal((await db.query<any>('select claim_night_outbound() result')).rows[0].result,null);
  await db.query("update night_outbound_queue set status='processing',started_at=now()-interval '16 minutes' where id=$1",[job.id]);
  assert.equal((await db.query<any>('select claim_night_outbound() result')).rows[0].result,null);
  assert.equal((await db.query<any>('select status from night_outbound_queue')).rows[0].status,'unknown');
  assert.equal((await db.query<any>("select finish_night_outbound($1,$2,'sent','wamid.stale') result",[job.id,job.attempt_id])).rows[0].result,false);
 }finally{await db.close();}
});

test('night operations report actual queuing, preserve actor, normalize duplicate phone/event and fail closed',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-15T02:00:00Z')});
 const inputs:any[]=[],id=randomUUID(),actor=randomUUID(),tenant=randomUUID(),event=randomUUID();
 const sb:any={rpc:async(name:string,args:any)=>{assert.equal(name,'enqueue_night_outbound');inputs.push(args);return{data:{id,availableAt:'2026-12-15T11:00:00Z'}};}};
 const work=(recipient:string,memberId:string)=>deferNightOutbound({kind:'meta_template',recipient,payload:{templateName:'gira',components:[{memberId}]},tracking:{tenantId:tenant,source:'aviso_gira',metadata:{eventId:event,filhoId:memberId}}},sb);
 const headers:any={},res:any={statusCode:200,setHeader:(k:string,v:string)=>headers[k]=v,json:(body:any)=>body};
 let completion:Promise<any>;
 nightOperationMiddleware({path:'/api/events'},res,()=>{completion=(async()=>{setNightActor(actor);await work('+55 (11) 99999-9999',randomUUID());return res.json({success:true});})();});
 const result=await completion!;assert.equal(result.nightMode.queued,1);assert.equal(inputs[0].p_actor,actor);assert.equal(inputs[0].p_operation,headers['X-Night-Operation']);
 await work('5511999999999',randomUUID());assert.equal(inputs[0].p_fingerprint,inputs[1].p_fingerprint);
 assert.equal(await deferNightOutbound({kind:'meta_template',recipient:'5511999999999',payload:{secret:'never persist this'},source:'forgot_password'},sb),null);assert.equal(inputs.length,2);
 await assert.rejects(()=>deferNightOutbound({kind:'sms',recipient:'5511999999999',payload:{message:'not sent'},source:'billing'},{rpc:async()=>({error:Error('offline')})}as any),{code:'NIGHT_QUEUE_UNAVAILABLE'});
});

test('night provider gate queues notices without contacting Meta and immediately delivers authentication',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-15T02:00:00Z')});
 const {configureWhatsAppDeliveryTracking}=await import('../api/lib/whatsappDeliveryTracking');
 const {sendMetaCloudTemplate}=await import('../api/lib/metaCloudSend');let enqueues=0,requests=0;
 const sb:any={rpc:async()=>{enqueues++;return{data:{id:randomUUID(),availableAt:'2026-12-15T11:00:00Z'}};},from(){const q:any={insert:()=>q,update:()=>q,select:()=>q,eq:()=>q,single:async()=>({data:{id:randomUUID()}}),then:(resolve:any)=>resolve({error:null})};return q;}};
 const old={WA_META_TOKEN:process.env.WA_META_TOKEN,WA_PHONE_NUMBER_ID:process.env.WA_PHONE_NUMBER_ID};process.env.WA_META_TOKEN='fixture-token';process.env.WA_PHONE_NUMBER_ID='fixture-phone';configureWhatsAppDeliveryTracking(sb);configureNightOutbound(sb);
 t.after(()=>{configureWhatsAppDeliveryTracking(null as any);configureNightOutbound(undefined as any);for(const [k,v]of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;});
 t.mock.method(globalThis,'fetch',async()=>{requests++;return Response.json({messages:[{id:'wamid.login'}]});});
 const queued:any=await sendMetaCloudTemplate('5511999999999','aviso_gira_lembrete_util_axecloud','pt_BR',[],{source:'aviso_gira'});assert.equal(queued.queued,true);assert.equal(requests,0);assert.equal(enqueues,1);
 const login=await sendMetaCloudTemplate('5511999999999','authentication_custom','pt_BR',[],{source:'member_password_recovery'},{sensitive:true});assert.equal(login.messageId,'wamid.login');assert.equal(requests,1);assert.equal(enqueues,1);
});

test('morning worker revalidates switches, cancels outdated events, marks timeouts unknown and never drains at night',async t=>{
 process.env.WA_TENANT_NOTIFICATION_DELAY_MS='0';process.env.WA_TENANT_CAMPAIGN_DELAY_MS='0';
 const {drainNightOutbound}=await import('../api/lib/nightOutboundWorker');
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-15T12:00:00Z')});
 const tenant=randomUUID(),jobs:any[]=[
  {id:randomUUID(),kind:'meta_template',recipient:'5511999999999',tenant_id:tenant,source:'cobranca_mensalidade',payload:{},tracking:{},attempt_id:randomUUID()},
  {id:randomUUID(),kind:'meta_template',recipient:'5511999999999',tenant_id:tenant,source:'aviso_gira',payload:{},tracking:{metadata:{eventId:randomUUID()}},attempt_id:randomUUID()},
  {id:randomUUID(),kind:'meta_text',recipient:'5511999999999',tenant_id:null,source:'notification',payload:{},tracking:{},attempt_id:randomUUID()},
 ];const finished:any[]=[];let claims=0,sends=0;
 const sb:any={rpc:async(name:string,args:any)=>{if(name==='claim_night_outbound'){claims++;return{data:jobs.shift()||null};}finished.push(args);return{data:true};},from(table:string){const q:any={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:table==='perfil_lider'?{id:tenant}:table==='whatsapp_config'?{metadata:{preferences:{notifFinanceiro:false}}}:table==='calendario_axe'?{data:'2026-12-14',tenant_id:tenant}:null})};return q;}};
 const result=await drainNightOutbound(sb,async()=>{sends++;throw Error('timeout after accepting message');});
 assert.equal(result.cancelled,2);assert.equal(sends,1);assert.deepEqual(finished.map(x=>x.p_status),['cancelled','cancelled','unknown']);
 t.mock.timers.setTime(new Date('2026-12-16T01:00:00Z').getTime());const previous=claims;await drainNightOutbound(sb,async()=>{sends++;return{};});assert.equal(claims,previous);assert.equal(sends,1);
});

test('a message prepared at 21:59 is retained if database work crosses 22:00 before Meta delivery',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-15T00:59:59Z')});
 const {configureWhatsAppDeliveryTracking}=await import('../api/lib/whatsappDeliveryTracking');
 const {sendMetaCloudTemplate}=await import('../api/lib/metaCloudSend');let requests=0,enqueues=0;
 const sb:any={rpc:async()=>{enqueues++;return{data:{id:randomUUID(),availableAt:'2026-12-15T11:00:00Z'}};},from(){const q:any={insert:()=>q,update:()=>q,select:()=>q,eq:()=>q,single:async()=>{t.mock.timers.setTime(new Date('2026-12-15T01:00:00Z').getTime());return{data:{id:randomUUID()}};},then:(resolve:any)=>resolve({error:null})};return q;}};
 const old={WA_META_TOKEN:process.env.WA_META_TOKEN,WA_PHONE_NUMBER_ID:process.env.WA_PHONE_NUMBER_ID};process.env.WA_META_TOKEN='fixture';process.env.WA_PHONE_NUMBER_ID='fixture';configureWhatsAppDeliveryTracking(sb);configureNightOutbound(sb);
 t.after(()=>{configureWhatsAppDeliveryTracking(null as any);configureNightOutbound(undefined as any);for(const[k,v]of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;});
 t.mock.method(globalThis,'fetch',async()=>{requests++;return Response.json({messages:[{id:'unexpected'}]});});
 const result:any=await sendMetaCloudTemplate('5511999999999','notice','pt_BR',[],{source:'notification'});
 assert.equal(result.queued,true);assert.equal(enqueues,1);assert.equal(requests,0);
});
