import fs from 'node:fs';
import path from 'node:path';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const fixture=path.resolve('artifacts/mercadopago-ui');fs.mkdirSync(fixture,{recursive:true});
fs.writeFileSync(path.join(fixture,'auth.ts'),'export const authFetch=(url,init)=>fetch(url,init);');
fs.writeFileSync(path.join(fixture,'index.html'),'<html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script></html>');
fs.writeFileSync(path.join(fixture,'main.tsx'),`import React from 'react';import{createRoot}from'react-dom/client';import Dialog from '../../src/components/payments/MercadoPagoMonthlyDialog';
createRoot(document.getElementById('root')).render(<Dialog tenantId="fad75b91-d2eb-4805-b5a3-c19e8a073bed" debt={{id:'30000000-0000-4000-8000-000000000001',descricao:'Mensalidade de dezembro'}} onClose={()=>{}} onPaid={()=>document.body.dataset.paid='true'}/>);`);
await build({entryPoints:[path.join(fixture,'main.tsx')],outfile:path.join(fixture,'app.js'),bundle:true,platform:'browser',format:'esm',jsx:'automatic',define:{'process.env.NODE_ENV':'"test"'},plugins:[{name:'mock-auth',setup(builder){builder.onLoad({filter:/authenticatedFetch\.tsx?$/},()=>({contents:'export const authFetch=(url,init)=>fetch(url,init);',loader:'ts'}));}}]});
const server=createServer((req,res)=>{const file=req.url==='/app.js'?'app.js':req.url==='/app.css'?'app.css':'index.html';res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(path.join(fixture,file)));});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
console.log('UI server ready'); const browser=await chromium.launch({headless:true});let requests=0,confirmed=false,mode='pix';
try{
 console.log('Browser ready'); const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/api/v1/mercadopago/**',async route=>{
  const url=route.request().url();
  if(url.includes('/monthly/context'))return route.fulfill({json:{amount:89.9,publicKey:'TEST-public-key'}});
  if(url.endsWith('/monthly/pay')){requests++;const body=route.request().postDataJSON();assert.equal(body.expected_amount_cents,8990);assert.equal(body.tenant_id,'fad75b91-d2eb-4805-b5a3-c19e8a073bed');mode=body.method;
   await new Promise(resolve=>setTimeout(resolve,150));return route.fulfill({json:{payment:{id:body.attempt_id,status:'pending',method:body.method,amount:89.9,pixCode:'000201-test-pix',expiresAt:'2026-12-18T23:00:00Z',...(mode==='card'?{providerId:'987',challenge:{externalResourceURL:'https://bank.example.test/challenge',creq:'bank-challenge'}}:{})}}});}
  if(url.includes('/monthly/status/'))return route.fulfill({json:{payment:{id:url.split('/').at(-1),status:confirmed?'approved':'pending',confirmed,amount:89.9,method:mode}}});
  throw Error(url);
 });
 await page.route('https://sdk.mercadopago.com/js/v2',route=>route.fulfill({contentType:'application/javascript',body:`window.MercadoPago=class{bricks(){return{create:async(name,id,options)=>{const host=document.getElementById(id),button=document.createElement('button');if(name==='statusScreen'){if(options.initialization.paymentId!=='987'||options.initialization.additionalInfo.creq!=='bank-challenge')throw Error('Bad challenge');host.textContent='Autenticação segura do banco';return{unmount:async()=>host.replaceChildren()};}button.textContent='Pagar com cartão seguro';button.onclick=()=>options.callbacks.onSubmit({token:'test-token-12345678',payment_method_id:'visa',payer:{email:'qa@example.com',identification:{type:'CPF',number:'12345678909'}}});host.append(button);return{unmount:async()=>host.replaceChildren()};}}}};`}));
 const url=`http://127.0.0.1:${server.address().port}/`;
 page.setDefaultTimeout(15000); await page.goto(url,{timeout:15000,waitUntil:'domcontentloaded'}); console.log('Checkout loaded');await page.getByRole('textbox',{name:'E-mail para o pagamento'}).fill('qa@example.com');await page.getByRole('textbox',{name:'CPF do pagador'}).fill('12345678909');
 await page.getByRole('button',{name:'Gerar Pix',exact:true}).dblclick();await page.getByRole('textbox',{name:'Código Pix copia e cola'}).waitFor();assert.equal(requests,1);
 fs.mkdirSync('artifacts/mercadopago-ui',{recursive:true});await page.screenshot({path:'artifacts/mercadopago-ui/pix-mobile.png',fullPage:true});
 confirmed=true;await page.getByRole('button',{name:'Consultar confirmação'}).click();await page.getByText('Pagamento confirmado. Sua mensalidade foi baixada automaticamente.').waitFor();assert.equal(await page.locator('body').getAttribute('data-paid'),'true');
 confirmed=false;await page.reload();await page.getByRole('button',{name:'Cartão de crédito',exact:true}).click();await page.getByRole('button',{name:'Pagar com cartão seguro'}).click();await page.getByText('Aguardando confirmação do pagamento.').waitFor();await page.getByText('Autenticação segura do banco',{exact:true}).waitFor();assert.equal(requests,2);assert.equal(mode,'card');
 assert.deepEqual(errors,[]);console.log('PASS: Pix, cartão incorporado, dupla submissão, confirmação e layout móvel. Nenhum provedor real foi chamado.');
}catch(error){console.error('UI CHECK FAILED',error);process.exitCode=1;}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
