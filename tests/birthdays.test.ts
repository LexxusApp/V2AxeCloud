import test from 'node:test';
import assert from 'node:assert/strict';
import {birthdayClock,birthdayPeople,observedBirthday,parseBirthday} from '../lib/birthdayCalendar';
import {birthdayChatIntent,setBirthdayChatIntent,takeBirthdayDraft} from '../src/lib/birthdayChatIntent';
import {normalizeChildPayload} from '../api/lib/tenantAccess';
import {birthdayFailure,deliverBirthdayEvent,runBirthdayJobs} from '../api/lib/birthdayDispatch';
import {buildMetaTemplateComponentsForTipo,resolveMetaTemplateName,usesMetaUtilityTemplateFlow} from '../api/lib/whatsappMetaCloud';
import {automationJobs} from '../scripts/vps-automation.mjs';
import {birthdayTemplates} from '../scripts/meta-whatsapp-birthday-templates.mjs';
import {isPilotPersonalMemberOperation} from '../lib/memberOperationScope.js';
import {classifyPilotDelegatedOperation} from '../lib/delegatedPolicy.js';

test('Brazil civil day and leap birthdays do not depend on server timezone',()=>{
 assert.deepEqual(birthdayClock(new Date('2026-12-01T02:59:59Z')),{day:'2026-11-30',month:'2026-11',hour:23});
 assert.equal(observedBirthday('2000-02-29',2026),'2026-02-28');assert.equal(observedBirthday('2000-02-29',2028),'2028-02-29');
 for(const raw of ['2001-02-29','2026-04-31','bad','2000-13-01','2000-00-01','2000-01-00'])assert.equal(parseBirthday(raw),null,raw);
});
test('community projection excludes hidden/inactive/future members and sensitive fields; today comes first',()=>{
 const base={status:'Ativo',display_birthday:true,data_nascimento:'1980-11-01',foto_url:'https://example.com/photo.jpg',user_id:'peer',telefone:'secret',cpf:'secret'};
 const rows=[{...base,id:'1',nome:'Primeiro'},{...base,id:'2',nome:'Hoje',data_nascimento:'2000-11-29'},{...base,id:'3',nome:'Oculto',display_birthday:false},{...base,id:'4',nome:'Inativo',status:'Inativo'},{...base,id:'5',nome:'Futuro',data_nascimento:'2030-11-29'},{...base,id:'6',nome:'Sem acesso',user_id:null,foto_url:'javascript:alert(1)'},{...base,id:'7',nome:'Eu',user_id:'self'}];
 const people=birthdayPeople(rows,'2026-11','self',new Date('2026-11-29T12:00:00Z'));
 assert.deepEqual(people.map(p=>p.id),['2','7','1','6']);assert.equal(people.find(p=>p.id==='7')?.canGreet,false);assert.equal(people.find(p=>p.id==='6')?.photoUrl,null);
 assert.deepEqual(Object.keys(people[0]).sort(),['id','name','photoUrl','birthDay','birthMonth','isToday','canGreet'].sort());
 assert.equal(birthdayPeople([{...base,id:'leap',nome:'Leap',data_nascimento:'2000-02-29'}],'2026-02','self',new Date('2026-02-28T15:00:00Z'))[0].isToday,true);
});
test('preferences are independent strict booleans and personal chat drafts are scoped and consumed once',()=>{
 assert.deepEqual(normalizeChildPayload({display_birthday:false,receive_birthday_greetings:true}),{display_birthday:false,receive_birthday_greetings:true});
 assert.throws(()=>normalizeChildPayload({display_birthday:'false'}));assert.throws(()=>normalizeChildPayload({receive_birthday_greetings:null}));
 setBirthdayChatIntent('house','self','thread','Maria Souza');assert.equal(birthdayChatIntent('other','self'),null);assert.equal(birthdayChatIntent('house','other'),null);
 assert.equal(takeBirthdayDraft('house','self','other'),'');assert.match(takeBirthdayDraft('house','self','thread'),/Maria/);assert.equal(takeBirthdayDraft('house','self','thread'),'');
});
test('birthday APIs are personal reads, never an unrestricted manager endpoint bypass',()=>{
 for(const path of ['/api/v1/birthdays','/api/v1/birthdays/inbox']){assert.equal(isPilotPersonalMemberOperation(path,'GET'),true);assert.equal(classifyPilotDelegatedOperation(path,'GET').type,'personal');assert.equal(isPilotPersonalMemberOperation(path,'POST'),false);}
 assert.equal(isPilotPersonalMemberOperation('/api/v1/birthdays/deliveries','GET'),false);
 assert.equal(classifyPilotDelegatedOperation('/api/v1/birthdays/deliveries','GET').type,'module');
});
test('birthday schedule starts at nine and stops at twenty while preserving other jobs',()=>{
 const jobs=(s:string)=>automationJobs('dispatch',new Date(s));assert.deepEqual(jobs('2026-11-29T11:59:00Z'),[]);assert.deepEqual(jobs('2026-11-29T12:00:00Z'),['birthdays']);assert.deepEqual(jobs('2026-11-29T22:59:00Z'),['birthdays']);assert.deepEqual(jobs('2026-11-29T23:00:00Z'),['mensalidades']);assert.deepEqual(jobs('2026-11-30T00:00:00Z'),[]);
});
test('WhatsApp uses dedicated templates with the correct ordered variables and marketing classification',()=>{
 assert.equal(resolveMetaTemplateName('aniversario'),'axecloud_aniversario_membro_v1');assert.equal(usesMetaUtilityTemplateFlow('aniversario'),true);
 assert.deepEqual(buildMetaTemplateComponentsForTipo('aniversario','Maria','Casa'),[{type:'body',parameters:[{type:'text',text:'Maria'},{type:'text',text:'Casa'}]}]);
 assert.deepEqual(buildMetaTemplateComponentsForTipo('aniversario_resumo','Zelador','Casa',{aniversariantes:'Maria, João'})[0].parameters?.map(x=>(x as any).text),['Casa','Maria, João']);
 for(const template of birthdayTemplates){assert.equal(template.category,'MARKETING');assert.ok(template.components[0].text.length<1024);}
});
test('claims prevent duplicate external sends and each channel finishes with its own token',async()=>{
 let claim=false,sends=0;const finished:any[]=[];
 const db:any={rpc:async(name:string,args:any)=>{if(name==='claim_birthday_delivery'){if(claim)return{data:[],error:null};claim=true;return{data:[{id:'delivery',claim_token:'token',attempts:1,...args.p_event}],error:null};}finished.push(args);return{data:true,error:null};}};
 const event:any={tenant_id:'house',occurrence_date:'2026-11-29',recipient_key:'user',channel:'whatsapp',event_kind:'birthday'};
 const send=async()=>{sends++;return{status:'sent' as const,providerId:'provider'};};
 assert.deepEqual(await Promise.all([deliverBirthdayEvent(db,event,send,async()=>true),deliverBirthdayEvent(db,event,send,async()=>true)]),['sent','deduped']);assert.equal(sends,1);assert.equal(finished[0].p_token,'token');assert.equal(finished[0].p_provider_id,'provider');
 assert.equal(await deliverBirthdayEvent(db,event,send,async()=>false),'skipped');assert.equal(sends,1);
});
test('preferences rechecked after claim; ambiguous outcomes are never labelled sent',async()=>{
 let checks=0,sends=0,last:any;
 const db:any={rpc:async(name:string,args:any)=>{if(name==='claim_birthday_delivery')return{data:[{id:'delivery',claim_token:'token',attempts:1}],error:null};last=args;return{data:true,error:null};}};
 assert.equal(await deliverBirthdayEvent(db,{} as any,async()=>{sends++;return{status:'sent'};},async()=>++checks===1),'skipped');assert.equal(sends,0);assert.equal(last.p_status,'skipped');
 assert.equal(birthdayFailure(new Error('timeout')).status,'unknown');assert.equal(birthdayFailure({httpStatus:400,message:'rejected'}).status,'failed');assert.equal(birthdayFailure({code:'WA_SEND_IN_PROGRESS',statusCode:409}).status,'unknown');
 assert.equal(await deliverBirthdayEvent(db,{} as any,async()=>{throw Error('timeout');},async()=>true),'unknown');assert.equal(last.p_status,'unknown');
});


test('a preference lookup failure after claim is retryable without treating it as an external send',async()=>{
 let checks=0,sends=0,last:any;
 const db:any={rpc:async(name:string,args:any)=>name==='claim_birthday_delivery'?{data:[{id:'delivery',claim_token:'token',attempts:1}],error:null}:(last=args,{data:true,error:null})};
 const result=await deliverBirthdayEvent(db,{} as any,async()=>{sends++;return{status:'sent'};},async()=>{if(++checks===2)throw Error('DB temporarily unavailable');return true;});
 assert.equal(result,'failed');assert.equal(last.p_status,'failed');assert.equal(sends,0);
});

test('a push subscription lookup failure does not prevent WhatsApp processing or the leader inbox',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-29T12:00:00Z')});
 const house='51352144-c599-4607-a603-c78c6eef85b4',child='0db27731-01c9-4d18-bddb-cdb808a02a84',user='5d9268ee-4764-465e-a436-84d378ccff41',deliveries:any[]=[];
 const tables:Record<string,any[]>={perfil_lider:[{id:house,tenant_id:house,nome_terreiro:'Casa',deleted_at:null,is_blocked:false}],subscriptions:[{id:house,status:'active',expires_at:'2099-12-31T00:00:00Z'}],filhos_de_santo:[{id:child,nome:'Maria',tenant_id:house,lider_id:house,user_id:user,status:'Ativo',data_nascimento:'1990-11-29',display_birthday:true,receive_birthday_greetings:true}],birthday_deliveries:deliveries};
 const db:any={auth:{admin:{getUserById:async()=>({data:{user:{id:house,user_metadata:{}}},error:null})}},rpc:async(name:string,args:any)=>{
  if(name==='claim_birthday_delivery'){const e=args.p_event,key=[e.recipient_key,e.channel,e.event_kind].join(':');if(deliveries.some(row=>row.key===key))return{data:[],error:null};const row={...e,id:'delivery-'+deliveries.length,claim_token:'token',attempts:1,status:'processing',key};deliveries.push(row);return{data:[row],error:null};}
  const row=deliveries.find(row=>row.id===args.p_id);row.status=args.p_status;return{data:true,error:null};
 },from(table:string){const filters:((row:any)=>boolean)[]=[];let start=0,end=999;const result=()=>({data:(tables[table]||[]).filter(row=>filters.every(fn=>fn(row))).slice(start,end+1),error:table==='push_subscriptions'?{message:'unavailable'}:null});const q:any={select(){return q},eq(k:string,v:any){filters.push(row=>row[k]===v);return q},is(k:string,v:any){filters.push(row=>row[k]==v);return q},or(){return q},order(){return q},range(a:number,b:number){start=a;end=b;return q},maybeSingle:async()=>{const r=result();return{...r,data:r.data[0]||null}},then(resolve:any,reject:any){return Promise.resolve(result()).then(resolve,reject)}};return q;}};
 const result=await runBirthdayJobs(db);assert.equal(result.sent,2);assert.equal(result.errors,1);assert.equal(deliveries.filter(row=>row.channel==='whatsapp').length,2);assert.ok(deliveries.some(row=>row.event_kind==='birthday_summary'&&row.channel==='in_app'&&row.status==='sent'));
});
