import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import express from 'express';
import {TokenVerifier} from 'livekit-server-sdk';
import {delegatedAccessMiddleware} from '../api/lib/delegatedMiddleware';
import {registerStudyVideoRoutes} from '../api/lib/studyVideoRoutes';
import {classifyPilotDelegatedOperation} from '../lib/delegatedPolicy.js';
import {STUDY_VIDEO_PILOT_TENANT as tenant} from '../lib/studyVideoPolicy';

const memberId='22222222-2222-4222-8222-222222222222', childId='33333333-3333-4333-8333-333333333333';
const foreign='44444444-4444-4444-8444-444444444444';
const config={enabled:true,url:'wss://video.example.org',internalUrl:'http://127.0.0.1:7880',apiKey:'test-delegated',apiSecret:'a'.repeat(48)};
let serial=0;
async function fixture(run:(request:(path:string,body?:any)=>Promise<{status:number;data:any}>,state:any)=>Promise<void>, options:{active?:boolean;status?:string;house?:string;permissions?:Record<string,string>}={}) {
  const house=options.house||tenant;
  const tables:Record<string,any[]>={
    perfil_lider:[{id:house,tenant_id:house,nome_terreiro:'Teste',is_blocked:false,deleted_at:null}],
    filhos_de_santo:[{id:childId,user_id:memberId,nome:'Membro delegado',status:options.status||'Ativo',lider_id:house,tenant_id:house}],
    piloto_coadministradores:[{tenant_id:house,filho_id:childId,user_id:memberId,ativo:options.active!==false,permissoes:options.permissions||{inventory:'visualizar'}}],
  };
  const sb:any={auth:{getUser:async()=>({data:{user:{id:memberId,email:'member@example.invalid',user_metadata:{role:'admin'}}},error:null})},from(table:string){
    let rows=[...(tables[table]||[])];const query:any={select:()=>query,eq:(key:string,value:unknown)=>{rows=rows.filter(row=>row[key]===value);return query;},
      or:(expression:string)=>{const conditions=expression.split(',').map(part=>part.split('.eq.'));rows=rows.filter(row=>conditions.some(([key,value])=>row[key]===value));return query;},
      limit:(count:number)=>{rows=rows.slice(0,count);return query;},maybeSingle:async()=>({data:rows[0]||null,error:null}),
      then:(resolve:any)=>Promise.resolve({data:rows,error:null}).then(resolve)};return query;
  }};
  const room={name:`axe-study-${tenant}-existing`,metadata:JSON.stringify({tenantId:tenant,hostId:tenant,title:'Estudo'}),numParticipants:1};
  const state={serviceCalls:0,room};
  const app=express();app.use(express.json());app.use(delegatedAccessMiddleware(sb));
  registerStudyVideoRoutes(app,{supabaseAdmin:sb,config:()=>config,service:()=>({listRooms:async()=>{state.serviceCalls++;return [room];}} as any)});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');const origin='http://127.0.0.1:'+(server.address() as any).port;
  const token='delegated-video-test-'+(++serial);
  try {await run(async(path,body)=>{
    const response=await fetch(origin+'/api/study-video/'+path+(body?'':path.includes('?')?'':'?tenantId='+house),{method:body?'POST':'GET',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify({tenantId:house,...body})}:{})});
    return {status:response.status,data:await response.json()};
  },state);} finally {server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
}

test('the full middleware and video route allow participation with an unrelated management grant',async()=>fixture(async request=>{
  const access=await request('access');assert.equal(access.status,200);assert.equal(access.data.canHost,false);
  const join=await request('join',{roomId:`axe-study-${tenant}-existing`,canHost:true,role:'admin'});assert.equal(join.status,200);
  const claims=await new TokenVerifier(config.apiKey,config.apiSecret).verify(join.data.token);
  assert.equal(claims.sub,memberId);assert.ok(!claims.video?.roomAdmin);assert.equal(join.data.canHost,false);
}));
test('removing delegated management rights preserves participation for an active member',async()=>fixture(async request=>{
  assert.equal((await request('access')).status,200);
  assert.equal((await request('join',{roomId:`axe-study-${tenant}-existing`})).status,200);
},{active:false,permissions:{}}));
test('even a library manager cannot create, close or moderate rooms',async()=>fixture(async(request,state)=>{
  for(const path of ['rooms','end','mute'])assert.equal((await request(path,{roomId:state.room.name,title:'Estudo',participantId:memberId})).status,403);
  assert.equal(state.serviceCalls,0);
},{permissions:{library:'gerenciar',communications:'gerenciar'}}));
test('inactive members and cross-house requests remain blocked before reaching media services',async()=>{
  await fixture(async(request,state)=>{assert.equal((await request('access')).status,403);assert.equal(state.serviceCalls,0);},{status:'Inativo'});
  await fixture(async(request,state)=>{assert.equal((await request('access?tenantId='+foreign)).status,403);assert.equal((await request('join',{tenantId:foreign,roomId:state.room.name})).status,403);assert.equal(state.serviceCalls,0);});
});
test('personal classification does not enable video outside the approved pilot',async()=>fixture(async(request,state)=>{
  assert.equal((await request('access')).status,403);assert.equal((await request('join',{roomId:state.room.name})).status,403);assert.equal(state.serviceCalls,0);
},{house:foreign}));
test('only the exact member methods are personal, including trailing slash compatibility',()=>{
  for(const path of ['/api/study-video/access','/api/study-video/access/'])assert.deepEqual(classifyPilotDelegatedOperation(path,'GET'),{type:'personal'});
  for(const path of ['/api/study-video/join','/api/study-video/join/'])assert.deepEqual(classifyPilotDelegatedOperation(path,'POST'),{type:'personal'});
  for(const [path,method] of [['/api/study-video/access','POST'],['/api/study-video/join','GET'],['/api/study-video/unknown','GET'],['/api/study-video/rooms','POST']])assert.equal(classifyPilotDelegatedOperation(path,method).type,'blocked');
});
