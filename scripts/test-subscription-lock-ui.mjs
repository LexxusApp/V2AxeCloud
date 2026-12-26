import {build} from 'vite';
import {createServer} from 'node:http';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import {chromium} from 'playwright';
import QRCode from 'qrcode';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const root='artifacts/subscription-lock';await fs.mkdir(root,{recursive:true});
await fs.writeFile(root+'/index.html','<html lang="pt-BR"><head><meta name="viewport" content="width=device-width, initial-scale=1"/></head><body><div id="root"></div><script type="module" src="./fixture.tsx"></script></body></html>');
await fs.writeFile(root+'/fixture.tsx',`import React from 'react';import{createRoot}from'react-dom/client';import SubscriptionLock from '../../src/components/SubscriptionLock';import '../../src/index.css';
const session={access_token:'fixture-access',refresh_token:'fixture-refresh',expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,token_type:'bearer',user:{id:'11111111-1111-4111-8111-111111111111',email:'titular@example.test',app_metadata:{},user_metadata:{},aud:'authenticated',created_at:'2026-01-01'}};
window.__lockRestored=0;createRoot(document.getElementById('root')).render(<SubscriptionLock plan="premium" subscriptionStatus="expired" session={new URLSearchParams(location.search).has('no-session')?null:session} onAccessRestored={()=>{window.__lockRestored++;}}/>);`);
console.log('BUILDING_LOCK_FIXTURE');
await build({configFile:false,plugins:[react()],root:path.resolve(root),envDir:process.cwd(),base:'/',publicDir:false,build:{outDir:'compiled',emptyOutDir:true}});
const server=createServer(async(req,res)=>{let file=path.join(root,'compiled',req.url.split('?')[0]);if(req.url.includes('/index.html'))file=path.join(root,'compiled/index.html');if(req.url.startsWith('/axecloud-trident.png'))file='public/axecloud-trident.png';try{const type={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png'}[path.extname(file)]||'application/octet-stream';res.setHeader('Content-Type',type);res.end(await fs.readFile(file));}catch{res.writeHead(404).end();}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;console.log('LOCK_FIXTURE_READY');
const browser=await chromium.launch({headless:true});
const code='000201'+ '1234567890'.repeat(8),tenant='11111111-1111-4111-8111-111111111111';
const qr=await QRCode.toDataURL(code,{margin:2,width:280});
let currentPage;
try{for(const width of [1440,390]){
 const context=await browser.newContext({viewport:{width,height:1000}});context.setDefaultTimeout(15000);await context.addInitScript(()=>{window.__AXECLOUD_RUNTIME__={supabaseUrl:'https://lock-fixture.supabase.co',supabaseAnonKey:'fixture-anon'};Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('Clipboard denied');}},configurable:true});});
 let mode='ready',active=false,paid=false,posts=0;const requests=[];
 await context.route('**/*',async route=>{const r=route.request(),u=new URL(r.url());
  if(u.pathname.startsWith('/api/')){
   requests.push({path:u.pathname,auth:r.headers().authorization,body:r.postData()});
   if(u.pathname.endsWith('/context'))return route.fulfill({status:mode==='unauthorized'?401:200,json:mode==='unauthorized'?{error:'Unauthorized'}:{tenantId:mode==='other-tenant'?'22222222-2222-4222-8222-222222222222':tenant,nomeTerreiro:'Terreiro Teste',billingCycle:'monthly',active:false,email:'titular@example.test'}});
   if(u.pathname.endsWith('/config'))return route.fulfill({json:{pixAvailable:mode!=='unavailable',amountLabel:'R$ 69,90',billingCycle:'monthly'}});
   if(u.pathname.endsWith('/onboarding/status'))return route.fulfill({json:{active}});
   if(u.pathname.endsWith('/pix')&&r.method()==='POST'){posts++;return route.fulfill({status:mode==='provider-error'?503:200,json:mode==='provider-error'?{error:'Pagamento temporariamente indisponível.'}:{txid:'ValidPixCharge123',copyPaste:code,qrCodeDataUrl:mode==='without-qr'?null:qr,billingCycle:'monthly',status:'ATIVA'}});}
   if(u.pathname.endsWith('/status'))return route.fulfill({json:{paid:mode==='untrusted-paid'?'true':paid,status:mode==='expired'?'EXPIRADA':paid?'CONCLUIDA':'ATIVA',active:paid}});
   return route.fulfill({json:{}});
  }
  if(u.hostname!=='127.0.0.1')return route.abort();return route.continue();
 });
 const page=await context.newPage(),errors=[];currentPage=page;page.on('pageerror',e=>errors.push(e.message));
 const open=async(query='')=>page.goto(origin+'/'+root+'/index.html'+query,{waitUntil:'domcontentloaded'});
 await open();await page.getByRole('button',{name:'Copiar código Pix',exact:true}).waitFor();
 assert.equal(posts,1);assert.equal(requests.filter(r=>r.path.includes('/checkout/')).every(r=>r.auth==='Bearer fixture-access'),true,'parent session is used even when browser storage is empty');
 assert.deepEqual(JSON.parse(requests.find(r=>r.path.endsWith('/pix')).body),{tenantId:tenant,purpose:'renewal',billingCycle:'monthly'});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.screenshot({path:root+'/ready-'+width+'.png',fullPage:true});
 await page.getByRole('button',{name:'Quero encerrar minha conta',exact:true}).click();await page.getByRole('dialog').waitFor();await page.getByRole('button',{name:'Cancelar',exact:true}).click();
 await page.getByRole('button',{name:'Copiar código Pix',exact:true}).click();await page.getByText(/Não foi possível copiar automaticamente/).waitFor();assert.equal(await page.getByLabel('Pix copia e cola',{exact:true}).inputValue(),code);
 await page.getByRole('button',{name:'Já paguei, verificar pagamento',exact:true}).click();await page.getByText(/O pagamento ainda não foi confirmado/).waitFor();assert.equal(await page.evaluate(()=>window.__lockRestored),0);
 mode='untrusted-paid';await page.getByRole('button',{name:'Já paguei, verificar pagamento',exact:true}).click();await page.getByText('Não foi possível confirmar o pagamento com o provedor.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.__lockRestored),0);
 mode='ready';paid=true;await page.getByRole('button',{name:'Já paguei, verificar pagamento',exact:true}).click();await page.getByRole('heading',{name:'Pagamento confirmado',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.__lockRestored),0,'provider payment alone cannot release inactive access');
 active=true;await page.getByRole('button',{name:'Verificar liberação',exact:true}).click();await page.getByRole('link',{name:'Acessar painel',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.__lockRestored),1);
 await page.screenshot({path:root+'/active-'+width+'.png',fullPage:true});active=false;paid=false;
 for(const scenario of ['provider-error','unavailable','unauthorized','other-tenant','without-qr']){
  mode=scenario;const before=posts;await open();
  if(scenario==='unauthorized'||scenario==='other-tenant'){await page.getByRole('button',{name:'Fazer login novamente',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Tentar novamente',exact:true}).count(),0);assert.equal(posts,before);}
  else if(scenario==='without-qr'){await page.getByRole('button',{name:'Copiar código Pix',exact:true}).waitFor();assert.equal(await page.getByRole('img',{name:'QR Code Pix para renovar a assinatura'}).count(),0);}
  else{await page.getByRole('button',{name:'Tentar novamente',exact:true}).waitFor();if(scenario!=='provider-error')assert.equal(posts,before);}
  await page.screenshot({path:root+'/'+scenario+'-'+width+'.png',fullPage:true});
  if(scenario==='provider-error'){mode='ready';await page.getByRole('button',{name:'Tentar novamente',exact:true}).click();await page.getByRole('button',{name:'Copiar código Pix',exact:true}).waitFor();}
 }
 mode='ready';await open('?no-session');await page.getByRole('button',{name:'Fazer login novamente',exact:true}).waitFor();
 assert.deepEqual(errors,[]);console.log('PASS subscription lock '+width+'px: session snapshot, Pix, recovery, copy fallback, provider confirmation and access activation');
 await context.close();
}}catch(error){if(currentPage){console.log('FAILURE_BODY',await currentPage.locator('body').innerText().catch(()=>''));await currentPage.screenshot({path:root+'/failure.png',fullPage:true}).catch(()=>{});}throw error;}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
