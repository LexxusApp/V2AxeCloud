import test from 'node:test';import assert from 'node:assert/strict';import express from 'express';import{randomUUID}from'node:crypto';
import{registerMercadoPagoMonthlyRoutes}from'../api/lib/mercadoPagoMonthlyRoutes.ts';
import{MERCADO_PAGO_PILOT_TENANT as tenant}from'../lib/mercadoPagoMonthly.ts';

async function fixture(t:any,userId=tenant){
 const states:any[]=[];let consumed=0;
 const sb:any={auth:{getUser:async()=>({data:{user:{id:userId}},error:null})},rpc:async()=>({data:true,error:null}),from(table:string){
  let values:any,filters:any={},deleting=false;
  const q:any={select:()=>q,eq:(key:string,value:any)=>{filters[key]=value;return q;},gt:()=>q,or:()=>q,delete:()=>{deleting=true;return q;},
   insert:async(data:any)=>{states.push(data);return{error:null};},maybeSingle:async()=>{
    if(table==='perfil_lider')return{data:filters.id===tenant?{id:tenant,is_blocked:false}:null,error:null};
    if(table==='mp_monthly_oauth'&&deleting){const i=states.findIndex(row=>row.state_hash===filters.state_hash&&row.cookie_hash===filters.cookie_hash&&Date.parse(row.expires_at)>Date.now());if(i<0)return{data:null,error:null};consumed++;return{data:states.splice(i,1)[0],error:null};}
    return{data:null,error:null};}};return q;
 }};
 const app=express();app.use(express.json());registerMercadoPagoMonthlyRoutes(app,sb);const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
 const origin=`http://127.0.0.1:${(server.address()as any).port}`;
 const call=(path:string,body?:unknown,headers:any={})=>fetch(origin+path,{redirect:'manual',headers:{authorization:`Bearer test-mp-${randomUUID()}`,...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
 return{call,states,get consumed(){return consumed;}};
}
function enable(){process.env.MP_MONTHLY_ENABLED='true';process.env.MP_CLIENT_ID='123';process.env.MP_CLIENT_SECRET='secret';process.env.MP_PUBLIC_KEY='public';process.env.MP_WEBHOOK_SECRET='webhook';process.env.MP_TOKEN_ENCRYPTION_KEY=Buffer.alloc(32,3).toString('base64');}
test('apenas titular do piloto pode iniciar OAuth; fora do piloto nunca consulta a conexão',async t=>{
 enable();const f=await fixture(t);
 const unavailable=await f.call('/api/v1/mercadopago/connection?tenant_id='+randomUUID());assert.deepEqual(await unavailable.json(),{available:false,connected:false});
 assert.equal((await f.call('/api/v1/mercadopago/oauth/start',{tenant_id:randomUUID()})).status,403);
 const outsider=await fixture(t,randomUUID());assert.equal((await outsider.call('/api/v1/mercadopago/oauth/start',{tenant_id:tenant})).status,403);
 const started=await f.call('/api/v1/mercadopago/oauth/start',{tenant_id:tenant});assert.equal(started.status,200);
 const url=new URL((await started.json()).url);assert.equal(url.hostname,'auth.mercadopago.com.br');assert.equal(url.searchParams.get('code_challenge_method'),'S256');
 assert.ok(started.headers.get('set-cookie')?.includes('HttpOnly'));assert.ok(started.headers.get('set-cookie')?.includes('Secure'));
 assert.equal(f.states.length,1);assert.notEqual(f.states[0].state_hash,url.searchParams.get('state'));
});
test('callback exige cookie do navegador iniciador e consome state uma única vez, inclusive em recusa',async t=>{
 enable();const f=await fixture(t),start=await f.call('/api/v1/mercadopago/oauth/start',{tenant_id:tenant});
 const url=new URL((await start.json()).url),state=url.searchParams.get('state');
 const callback='/api/v1/mercadopago/oauth/callback?error=access_denied&state='+state;
 assert.equal((await f.call(callback)).status,400);assert.equal(f.consumed,0);
 const cookie=start.headers.get('set-cookie')!.split(';')[0];
 assert.equal((await f.call(callback,undefined,{cookie})).status,400);assert.equal(f.consumed,1);
 assert.equal((await f.call(callback,undefined,{cookie})).status,400);assert.equal(f.consumed,1);
});
test('webhook sem assinatura e pagamento sem autenticação não alcançam banco financeiro',async t=>{
 const app=express();app.use(express.json());registerMercadoPagoMonthlyRoutes(app,{auth:{getUser:async()=>({data:{user:null},error:Error('denied')})},from:()=>{throw Error('Unexpected database access');}} as any);
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
 const origin=`http://127.0.0.1:${(server.address()as any).port}`;
 assert.equal((await fetch(origin+'/api/v1/mercadopago/monthly/pay',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
 assert.equal((await fetch(origin+'/api/webhooks/mercadopago/monthly?data.id=123',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"type":"payment"}'})).status,401);
});
