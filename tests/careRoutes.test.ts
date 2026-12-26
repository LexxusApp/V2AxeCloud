import {test} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createCareDatabase} from './helpers/careDatabaseFixture';
import {registerCareRoutes,calculateCareSlots} from '../api/lib/careRoutes';
import {hashCareOtp,hashCareSession} from '../api/lib/carePortalAuth';
import {CARE_PILOT_TENANT as tenant,parseCareMoney,careBookingIssue,careErrorMessage} from '../lib/care';
import {classifyPilotDelegatedOperation} from '../lib/delegatedPolicy.js';

/** Supabase's query interface over a real, isolated PostgreSQL engine. */
function client(db:any){
 const ident=(value:string)=>{if(!/^[a-z_][a-z0-9_]*$/.test(value))throw Error('Invalid test SQL identifier');return '"'+value+'"';};
 return {
  async rpc(name:string,args:Record<string,unknown>){try{const keys=Object.keys(args);const sql=`select ${ident(name)}(${keys.map((k,n)=>ident(k)+'=> $'+(n+1)).join(',')}) result`;const result=await db.query(sql,Object.values(args).map(x=>x&&typeof x==='object'?JSON.stringify(x):x));return {data:result.rows[0].result,error:null};}catch(error){return {data:null,error};}},
  from(table:string){let mode='select',fields='*',rows:any,values:any[]=[];const filters:string[]=[];let single=false;
   const filter=(column:string,op:string,value:any)=>{if(value===null){filters.push(`${ident(column)} ${op==='!='?'is not':'is'} null`);}else{values.push(value);filters.push(`${ident(column)} ${op} $${values.length}`);}return q;};
   const q:any={select:(v='*')=>{fields=v;return q;},eq:(k:string,v:any)=>filter(k,'=',v),neq:(k:string,v:any)=>filter(k,'!=',v),gt:(k:string,v:any)=>filter(k,'>',v),lt:(k:string,v:any)=>filter(k,'<',v),is:(k:string,v:any)=>filter(k,'=',v),not:(k:string,op:string,v:any)=>filter(k,'!=',v),delete:()=>{mode='delete';return q;},insert:(v:any)=>{mode='insert';rows=v;return q;},update:(v:any)=>{mode='update';rows=v;return q;},maybeSingle:()=>{single=true;return run();},then:(resolve:any,reject:any)=>run().then(resolve,reject)};
   async function run(){try{let sql='';const where=filters.length?' where '+filters.join(' and '):'';
    if(mode==='select')sql='select '+(fields==='*'?'*':fields.split(',').map(ident).join(','))+' from '+ident(table)+where;
    else if(mode==='delete')sql='delete from '+ident(table)+where+' returning *';
    else if(mode==='insert'){const keys=Object.keys(rows);values=Object.values(rows);sql='insert into '+ident(table)+'('+keys.map(ident).join(',')+') values('+keys.map((_,n)=>'$'+(n+1)).join(',')+') returning *';}
    else {const keys=Object.keys(rows);const count=values.length;values.push(...Object.values(rows));sql='update '+ident(table)+' set '+keys.map((k,n)=>ident(k)+'=$'+(count+n+1)).join(',')+where+' returning *';}
    const result=await db.query(sql,values);return {data:single?(result.rows[0]||null):result.rows,error:null};
   }catch(error){return {data:null,error};}}
   return q;
  }
 };
}
test('HTTP/API enforces pilot, actor, granular grants, portal CSRF and private projections',async()=>{
 const db=await createCareDatabase();const sb=client(db);process.env.CARE_OTP_HMAC_SECRET='test-only-secret-'.repeat(4);
 await db.query('insert into perfil_lider(id,tenant_id,nome_terreiro) values($1,$1,$2)',[tenant,'Teste']);
 const action=async(a:string,i:any)=>(await sb.rpc('care_mutate',{p_actor:tenant,p_tenant:tenant,p_request:randomUUID(),p_action:a,p_input:i,p_person:null})).data;
 const person=(await action('person.save',{name:'Ana API',phone:'+5511999994444'})).data.id;
 await action('identity.link',{person_id:person,phone:'+5511999994444'});
 await action('note.save',{person_id:person,private_notes:'SEGREDO HTTP',entity:'Entidade privada',guidance:'Orientação pública',suggested_work:'INTERNO HTTP',shared:true});
 const app=express();app.use(express.json());let deliveries=0;
 registerCareRoutes(app,{supabaseAdmin:sb as any,verifyUser:async token=>({user:{id:token} as any,error:null}),otp:{code:()=> '123456',sendOtp:async phone=>{if(phone.endsWith('6666'))throw Error('Provider unavailable');deliveries++;}}});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const origin=`http://127.0.0.1:${(server.address() as any).port}`;
 const req=async(path:string,body?:any,user:string|null=tenant,cookie='',originHeader=origin)=>{const response=await fetch(origin+path,{method:body?'POST':'GET',headers:{...(user?{Authorization:'Bearer '+user}:{}),...(body?{'Content-Type':'application/json',Origin:originHeader}:{}),...(cookie?{Cookie:cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')||''};};
 const api='/api/v1/consultas';const portal='/api/v1/portal-consulente/'+tenant;
 try{
  assert.equal((await req(api+'/bootstrap?tenantId='+tenant)).status,200);
  assert.equal((await req(api+'/bootstrap?tenantId='+tenant,undefined,null)).status,401);
  assert.equal((await req(api+'/bootstrap?tenantId='+randomUUID())).status,403);
  assert.equal((await req(api+'/actions',{tenantId:tenant,action:'person.save',input:{name:'Sem id'}})).status,400);
  const service=(await action('service.save',{name:'Consulta de teste',duration_minutes:30,public_booking:true})).data.id;
  await action('settings.save',{enabled:true,weekly_hours:[{weekday:1,start:'09:00',end:'18:00'},{weekday:2,start:'09:00',end:'18:00'}]});
  const saturday=new Date();saturday.setUTCDate(saturday.getUTCDate()+((6-saturday.getUTCDay()+7)%7||7));saturday.setUTCHours(15,0,0,0);
  const unavailable=await req(api+'/actions',{tenantId:tenant,requestId:randomUUID(),action:'appointment.book',input:{person_id:person,service_id:service,starts_at:saturday.toISOString()}});
  assert.equal(unavailable.status,409);assert.match(unavailable.data.error,/horário não está disponível/);assert.ok(!unavailable.data.error.includes('atualizados por outra operação'));
  const delegate=randomUUID(),child=randomUUID();await db.query('insert into filhos_de_santo values($1,$2,$3,$3,$4,$5,$6)',[child,delegate,tenant,'Ativo','Gestor','test@example.test']);
  await db.query('insert into piloto_coadministradores(tenant_id,filho_id,user_id,ativo,permissoes) values($1,$2,$3,true,$4)',[tenant,child,delegate,JSON.stringify({finance:'gerenciar'})]);
  const onlyFinance=await req(api+'/bootstrap?tenantId='+tenant,undefined,delegate);assert.equal(onlyFinance.status,200);assert.equal(onlyFinance.data.capabilities.records,false);assert.equal(onlyFinance.data.people[0].phone,undefined);
  assert.equal((await req('/api/v1/consulentes/'+person+'/prontuario?tenantId='+tenant,undefined,delegate)).status,403);
  assert.equal((await req(api+'/actions',{tenantId:tenant,requestId:randomUUID(),action:'note.save',input:{person_id:person}},delegate)).status,403);
  assert.equal((await req(api+'/actions',{tenantId:tenant,requestId:randomUUID(),action:'encounter.register',input:{person_id:person,occurred_at:new Date().toISOString(),encounter_type:'Consulta'}},delegate)).status,403);
  assert.equal((await req(portal+'/otp/request',{phone:'11999994444'},null,'','https://attacker.example')).status,403);
  assert.equal((await req(portal+'/otp/request',{phone:'11999994444'},null)).status,200);assert.equal(deliveries,1);
  const login=await req(portal+'/otp/verify',{phone:'11999994444',code:'123456',name:'Ana API'},null);assert.equal(login.status,200);assert.equal(login.data.authenticated,true);assert.match(login.cookie,/HttpOnly; Secure; SameSite=Lax/);
  const cookie=login.cookie.split(';')[0];const overview=await req(portal+'/overview',undefined,null,cookie);assert.equal(overview.status,200);assert.equal(JSON.stringify(overview.data).includes('SEGREDO'),false);assert.equal(JSON.stringify(overview.data).includes('INTERNO'),false);assert.equal(JSON.stringify(overview.data).includes('Entidade privada'),false);
  assert.equal((await req(portal+'/otp/verify',{phone:'11999994444',code:'123456'},null)).status,401);
  assert.equal((await req(portal+'/actions',{requestId:randomUUID(),action:'charge.receive',input:{}},null,cookie)).status,400);
  assert.equal((await req(portal+'/logout',{},null,cookie)).status,200);assert.equal((await req(portal+'/overview',undefined,null,cookie)).status,401);
  const newPhone='11999995555';await req(portal+'/otp/request',{phone:newPhone},null);const fresh=await req(portal+'/otp/verify',{phone:newPhone,code:'123456',name:'Consulente novo'},null);assert.equal(fresh.status,200);
  assert.equal((await req(portal+'/otp/request',{phone:'11999996666'},null)).status,503);
  assert.equal((await db.query<any>('select count(*)::int n from care_otp where phone=$1',['+5511999996666'])).rows[0].n,0);
  await req(portal+'/otp/request',{phone:'11999997777'},null);
  await db.query("update care_otp set expires_at=now()-interval '1 second' where phone=$1",['+5511999997777']);
  assert.equal((await req(portal+'/otp/verify',{phone:'11999997777',code:'123456',name:'Expirado'},null)).status,401);
  await action('settings.save',{enabled:false,weekly_hours:[]});assert.notEqual((await req(portal+'/public',undefined,null)).status,200);
 }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await db.close();}
});
test('slots respect local opening hours, interval overlap and a bounded query window',()=>{
 assert.equal(parseCareMoney('50.00'),5000);assert.equal(parseCareMoney('50,00'),5000);assert.equal(parseCareMoney('1.250,50'),125050);assert.equal(parseCareMoney('0'),0);assert.ok(Number.isNaN(parseCareMoney('50.0000')));
 const slots=calculateCareSlots({from:new Date('2026-11-30T00:00:00Z'),to:new Date('2026-12-01T00:00:00Z'),now:new Date('2026-11-29T00:00:00Z'),timezone:'America/Sao_Paulo',durationMinutes:30,weeklyHours:[{weekday:1,start:'09:00',end:'10:00'}],busy:[{starts_at:'2026-11-30T12:00:00Z',ends_at:'2026-11-30T12:30:00Z'}]});
 assert.deepEqual(slots,[{starts_at:'2026-11-30T12:30:00.000Z',ends_at:'2026-11-30T13:00:00.000Z'}]);
 assert.deepEqual(classifyPilotDelegatedOperation('/api/v1/consultas/actions','POST',{action:'note.save'}),{type:'module',module:'care_records',level:'gerenciar'});
  assert.deepEqual(classifyPilotDelegatedOperation('/api/v1/consultas/actions','POST',{action:'encounter.register'}),{type:'module',module:'care_records',level:'gerenciar'});
});

test('booking feedback accounts for the weekday, whole duration, existing appointments and blocks',()=>{
 const settings={enabled:true,timezone:'America/Sao_Paulo',weekly_hours:[{weekday:1,start:'09:00',end:'18:00'},{weekday:2,start:'09:00',end:'18:00'}]},now=Date.parse('2026-11-30T10:00:00Z');
 const issue=(start:string,minutes=30,appointments:any[]=[],blocks:any[]=[])=>careBookingIssue(settings,start,minutes,appointments,blocks,now);
 assert.match(issue('2026-12-05T22:00:00-03:00'),/não atende neste dia/);
 assert.match(issue('2026-12-07T18:00:00-03:00'),/caber inteiro/);
 assert.match(issue('2026-12-07T17:45:00-03:00'),/caber inteiro/);
 assert.equal(issue('2026-12-07T17:30:00-03:00'),'');
 const appointment={starts_at:'2026-12-07T12:00:00Z',ends_at:'2026-12-07T12:30:00Z',status:'confirmed'};
 assert.match(issue('2026-12-07T09:00:00-03:00',30,[appointment]),/Já existe um atendimento/);
 assert.equal(issue('2026-12-07T09:30:00-03:00',30,[appointment]),'');
 assert.equal(issue('2026-12-07T09:00:00-03:00',30,[{...appointment,status:'cancelled'}]),'');
 assert.match(issue('2026-12-07T09:00:00-03:00',30,[],[appointment]),/bloqueado/);
 assert.match(careBookingIssue({...settings,weekly_hours:[]},'',30),/Configure os dias/);
 assert.match(careBookingIssue({...settings,enabled:false},'',30),/desabilitados/);
 assert.match(careErrorMessage({code:'23P01'}),/horário não está disponível/);
 assert.match(careErrorMessage({code:'23505'}),/atualizados/);
});
