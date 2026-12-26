import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {tenantModuleAccessMiddleware,moduleAccessHandler,moduleAccessControlPath,readModuleAccess} from '../api/lib/tenantModuleAccess';
import worker,{signedCookie} from '../cloudflare/pilot-interface-worker.js';

test('blocked managers cannot invoke module reads or writes; renewal stays available',async()=>{
 let state='subscription_expired',calls=0;const id='11111111-1111-4111-8111-111111111111';
 const sb:any={rpc:async()=>({data:state,error:null})};
 const verify:any=async()=>({user:{id},error:null});
 const app=express();app.get('/api/v1/account/module-access',moduleAccessHandler(sb,verify));
 app.use(tenantModuleAccessMiddleware(sb,verify));
 app.all('/api/v1/module',(_req,res)=>{calls++;res.json({private:true});});
 app.post('/api/v1/checkout/efi/pix',(_req,res)=>res.json({renewal:true}));
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
 const origin='http://127.0.0.1:'+(server.address() as any).port,headers={Authorization:'Bearer verified-test'};
 try{
  for(const denied of ['subscription_expired','blocked','deleted','revoked']){
   state=denied;
   for(const method of ['GET','POST','PATCH','DELETE']){
    const r=await fetch(origin+'/api/v1/module',{method,headers});assert.equal(r.status,denied==='revoked'?401:403);
    const body=await r.json();assert.equal(body.state,denied);assert.equal(body.userId,id);
    assert.match(r.headers.get('set-cookie')||'',/Max-Age=0/);
   }
  }
  assert.equal(calls,0);
  state='subscription_expired';const check=await fetch(origin+'/api/v1/account/module-access',{headers});assert.deepEqual(await check.json(),{userId:id,state,allowed:false});
  assert.equal((await fetch(origin+'/api/v1/checkout/efi/pix',{method:'POST',headers})).status,200);
  for(const allowed of ['active','member']){state=allowed;assert.equal((await fetch(origin+'/api/v1/module',{headers})).status,200);}
  state='invalid-response';assert.equal((await fetch(origin+'/api/v1/module',{headers})).status,503);
 }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
});

test('database failures never become module permission, and renewal exemptions have exact boundaries',async()=>{
 await assert.rejects(readModuleAccess({rpc:async()=>({error:{message:'offline'}})} as any,'id'));
 for(const p of ['/api/v1/checkout/efi/pix','/api/v1/account/module-access','/api/tenant-info','/api/v1/onboarding/status'])assert.equal(moduleAccessControlPath(p),true,p);
 for(const p of ['/api/v1/checkout/efi-unsafe','/api/v1/onboarding/activate','/api/pilot/interface-access','/api/v1/account/module-access/unsafe','/api/admin-console/payments'])assert.equal(moduleAccessControlPath(p),false,p);
});

test('an existing signed manager cookie cannot open a blocked house or its private interface assets',async()=>{
 const secret='a-valid-sufficiently-long-test-secret',tenant='11111111-1111-4111-8111-111111111111';
 const cookie=await signedCookie(secret,tenant);
 const env:any={PILOT_COOKIE_SECRET:secret,INTERFACE_ROLLOUT_MODE:'managers',moduleAccessState:async(id:string)=>{assert.equal(id,tenant);return 'subscription_expired';},CURRENT_APP:{fetch:async()=>new Response('<html>renewal application</html>',{headers:{'Content-Type':'text/html'}})},ASSETS:{fetch:async()=>{throw Error('Private assets must not be served');}}};
 const request=(path:string)=>new Request('https://axecloud.com.br'+path,{headers:{Cookie:'__Host-axecloud-pilot='+cookie}});
 const page=await worker.fetch(request('/dashboard'),env);assert.equal(page.status,200);assert.match(await page.text(),/renewal application/);assert.match(page.headers.get('set-cookie')||'',/Max-Age=0/);
 const asset=await worker.fetch(request('/assets/pilot-20261101/index.js'),env);assert.equal(asset.status,403);
 env.moduleAccessState=async()=>{throw Error('Database unavailable');};assert.equal((await worker.fetch(request('/dashboard'),env)).status,503);
});
