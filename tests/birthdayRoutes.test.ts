import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {randomUUID} from 'node:crypto';
import {registerBirthdayRoutes} from '../api/lib/birthdayRoutes';
import {registerFilhoHomeRoutes} from '../api/lib/filhoHomeRoutes';
const house=randomUUID(),otherHouse=randomUUID(),self=randomUUID(),peer=randomUUID(),otherUser=randomUUID(),ownId=randomUUID(),peerId=randomUUID();
function fixture(){
 const profiles=[{id:house,tenant_id:house,nome_terreiro:'Casa A'},{id:otherHouse,tenant_id:otherHouse,nome_terreiro:'Casa B'}];
 const children:any[]=[{id:ownId,user_id:self,tenant_id:house,lider_id:house,nome:'Self',status:'Ativo',data_nascimento:'1980-11-29',display_birthday:true,receive_birthday_greetings:true},{id:peerId,user_id:peer,tenant_id:house,lider_id:house,nome:'Peer',status:'Ativo',data_nascimento:'1990-11-01',display_birthday:true,receive_birthday_greetings:true,cpf:'sensitive'},{id:randomUUID(),user_id:otherUser,tenant_id:otherHouse,lider_id:otherHouse,nome:'Foreign',status:'Ativo',data_nascimento:'1980-11-01'}];
 const notices:any[]=[{id:randomUUID(),tenant_id:house,recipient_user_id:self,channel:'in_app',status:'sent',event_kind:'birthday',subject_id:ownId,occurrence_date:'2026-11-29',created_at:'2026-11-29T12:00:00Z'},{id:randomUUID(),tenant_id:house,recipient_user_id:peer,channel:'in_app',status:'sent',event_kind:'birthday',subject_id:peerId,occurrence_date:'2026-11-01',created_at:'2026-11-01T12:00:00Z'}];
 const db:any={auth:{getUser:async(token:string)=>({data:{user:{id:token,email:`${token}@example.invalid`}},error:null}),admin:{getUserById:async(id:string)=>({data:{user:{id,email:`${id}@example.invalid`}}})}},from(table:string){let filters:((row:any)=>boolean)[]=[],update:any;let start=0,end=999;
   const source=()=>table==='perfil_lider'?profiles:table==='filhos_de_santo'?children:table==='birthday_deliveries'?notices:[];
   const result=()=>{const rows=source().filter(row=>filters.every(fn=>fn(row))).slice(start,end+1);if(update)rows.forEach(row=>Object.assign(row,update));return{data:rows,error:null};};
   const q:any={select(){return q;},eq(key:string,value:any){filters.push(row=>row[key]===value);return q;},in(key:string,values:any[]){filters.push(row=>values.includes(row[key]));return q;},is(key:string,value:any){filters.push(row=>row[key]==value);return q;},ilike(key:string,value:string){filters.push(row=>String(row[key]||'').toLowerCase()===value.toLowerCase());return q;},or(value:string){const ids=value.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g)||[];filters.push(row=>table==='perfil_lider'?ids.includes(row.id)||ids.includes(row.tenant_id):ids.includes(row.tenant_id||row.lider_id));return q;},order(){return q;},limit(n:number){end=n-1;return q;},range(a:number,b:number){start=a;end=b;return q;},update(body:any){update=body;return q;},lt(){return q;},maybeSingle:async()=>{const r=result();return {...r,data:r.data[0]||null};},single:async()=>{const r=result();return{...r,data:r.data[0]||null};},then(resolve:any,reject:any){return Promise.resolve(result()).then(resolve,reject);}};
   return q;
 }};return{db,children,notices};
}
async function server(t:any){const f=fixture(),app=express();app.use(express.json());registerBirthdayRoutes(app,f.db);registerFilhoHomeRoutes(app,{supabaseAdmin:f.db});const listener=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>listener.once('listening',resolve));t.after(()=>new Promise<void>((resolve,reject)=>listener.close(error=>error?reject(error):resolve())));const port=(listener.address() as any).port;return{...f,get:async(path:string,user=self,init:any={})=>fetch(`http://127.0.0.1:${port}${path}`,{...init,headers:{...(user?{Authorization:'Bearer '+user}:{}),'Content-Type':'application/json'}})};}
test('birthday list requires authentication and a live same-house binding',async t=>{
 const f=await server(t);assert.equal((await f.get(`/api/v1/birthdays?tenantId=${house}&month=2026-11`,'' )).status,401);
 assert.equal((await f.get(`/api/v1/birthdays?tenantId=${otherHouse}&month=2026-11`)).status,403);
 assert.equal((await f.get(`/api/v1/birthdays?tenantId=${house}&month=2026-13`)).status,400);
 const response=await f.get(`/api/v1/birthdays?tenantId=${house}&month=2026-11`);assert.equal(response.status,200);assert.match(response.headers.get('cache-control')||'',/no-store/);const body=await response.json();assert.equal(body.data.length,2);assert.equal(JSON.stringify(body).includes('sensitive'),false);assert.equal(JSON.stringify(body).includes('1990'),false);
 f.children[0].status='Inativo';assert.equal((await f.get(`/api/v1/birthdays?tenantId=${house}`)).status,403);
});
test('private inbox and read endpoint do not disclose or mutate another user notification',async t=>{
 const f=await server(t),response=await f.get(`/api/v1/birthdays/inbox?tenantId=${house}`),body=await response.json();assert.equal(response.status,200);assert.equal(body.data.length,1);assert.equal(body.data[0].id,f.notices[0].id);
 assert.equal((await f.get(`/api/v1/birthdays/inbox/${f.notices[1].id}/read`,self,{method:'PATCH',body:JSON.stringify({tenantId:house})})).status,404);assert.equal(f.notices[1].read_at,undefined);
 assert.equal((await f.get(`/api/v1/birthdays/inbox/${f.notices[0].id}/read`,self,{method:'PATCH',body:JSON.stringify({tenantId:house})})).status,200);assert.ok(f.notices[0].read_at);
 assert.equal((await f.get(`/api/v1/birthdays/deliveries?tenantId=${house}`)).status,403);
});
test('profile only persists the authenticated member preferences with strict boolean validation',async t=>{
 const f=await server(t);assert.equal((await f.get('/api/v1/filho/profile',self,{method:'PATCH',body:JSON.stringify({display_birthday:'false'})})).status,400);
 const response=await f.get('/api/v1/filho/profile',self,{method:'PATCH',body:JSON.stringify({id:peerId,user_id:peer,display_birthday:false,receive_birthday_greetings:false})});assert.equal(response.status,200);assert.equal(f.children[0].display_birthday,false);assert.equal(f.children[0].receive_birthday_greetings,false);assert.equal(f.children[1].display_birthday,true);assert.equal(f.children[0].user_id,self);
});
