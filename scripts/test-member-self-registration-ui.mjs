import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import path from 'node:path';
import os from 'node:os';

const directory=await fs.mkdtemp(path.join(os.tmpdir(),'axe-member-join-ui-'));
await build({stdin:{contents:"import React from 'react';import {createRoot} from 'react-dom/client';import Page from './src/views/MemberSelfRegistration';createRoot(document.getElementById('root')).render(<Page/>);",resolveDir:process.cwd(),loader:'tsx'},outfile:path.join(directory,'app.js'),bundle:true,platform:'browser',format:'esm',jsx:'automatic',define:{'process.env.NODE_ENV':'"test"','import.meta.env':'{}'},logLevel:'silent'});
const server=createServer(async(req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname;if(pathname==='/app.js'||pathname==='/app.css'){res.setHeader('Content-Type',pathname.endsWith('.js')?'text/javascript':'text/css');res.end(await fs.readFile(path.join(directory,pathname.slice(1))));}else {res.setHeader('Content-Type','text/html');res.end('<!doctype html><html lang="pt-BR"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="/app.js"></script></body></html>');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true});
const token='t'.repeat(43),memberId='11111111-1111-4111-8111-111111111111';
await fs.mkdir('artifacts/member-registration-validation',{recursive:true});
try {
  for(const width of [1440,390]) {
    const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();
    page.setDefaultTimeout(60000);
    const errors=[],completed=[];let attempts=0;
    page.on('pageerror',error=>errors.push(error.message));
    await context.addInitScript(()=>{window.__AXECLOUD_RUNTIME__={supabaseUrl:'https://member-join-fixture.supabase.co',supabaseAnonKey:'fixture-anon'};});
    await page.route('**/api/**',async route=>{
      const u=new URL(route.request().url()),body=route.request().postDataJSON();
      if(u.pathname.endsWith('/self-registration/'+token))return route.fulfill({json:{houseName:'Terreiro Base',channels:{whatsapp:true,sms:true}}});
      if(u.pathname.endsWith('/request')){assert.ok(body.phone.includes('55')||body.phone.startsWith('11'));return route.fulfill({json:{challengeId:memberId,channel:body.channel,retryAfter:60,expiresAt:new Date(Date.now()+600000).toISOString()}});}
      if(u.pathname.endsWith('/complete')){completed.push(body);attempts++;return route.fulfill(attempts===1?{status:400,json:{error:'Código inválido. Confira o WhatsApp.',code:'invalid_code'}}:{json:{success:true,memberId,tenantId:'fad75b91-d2eb-4805-b5a3-c19e8a073bed'}});}
      if(u.pathname==='/api/auth/filho-login'){assert.equal(body.identifier,memberId);assert.equal(body.password,'TesteForte@2026');return route.fulfill({status:503,json:{error:'Sessão simulada indisponível'}});}
      return route.fulfill({json:{success:true}});
    });
    await page.goto(origin+'/entrar?cadastro-membro='+token,{waitUntil:'domcontentloaded',timeout:60000});
    await page.getByRole('heading',{name:'Terreiro Base',exact:true}).waitFor();
    await page.getByLabel('Seu nome',{exact:true}).fill('Maria Silva');
    await page.getByLabel(/Seu WhatsApp/).fill('11999999999');
    await page.getByLabel('Crie sua senha',{exact:true}).fill('TesteForte@2026');
    await page.getByLabel('Confirme sua senha',{exact:true}).fill('TesteForte@2026');
    assert.equal(await page.getByRole('textbox',{name:/e-mail/i}).count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.screenshot({path:`artifacts/member-registration-validation/form-${width}.png`,fullPage:true});
    await page.getByRole('button',{name:'Receber código no WhatsApp',exact:true}).click();
    await page.getByLabel('Código de confirmação',{exact:true}).fill('123456');
    await page.getByRole('button',{name:'Confirmar e entrar',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'Código inválido'}).waitFor();
    assert.equal(completed[0].tenantId,undefined);assert.equal(completed[0].role,undefined);
    await page.screenshot({path:`artifacts/member-registration-validation/code-${width}.png`,fullPage:true});
    await page.getByLabel('Código de confirmação',{exact:true}).fill('654321');
    await page.getByRole('button',{name:'Confirmar e entrar',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'Seu cadastro foi concluído'}).waitFor();
    await page.getByRole('link',{name:'Entrar com WhatsApp e senha'}).waitFor();
    assert.deepEqual(errors,[]);
    console.log(`Cadastro ${width}px: formulário, telefone, OTP, falha de código e retomada de login validados.`);
    await context.close();
  }
  // SMS path including switching after a WhatsApp delivery failure.
  for(const width of [1440,390]) {
    const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();
    await context.addInitScript(()=>{window.__AXECLOUD_RUNTIME__={supabaseUrl:'https://member-join-fixture.supabase.co',supabaseAnonKey:'fixture-anon'};});
    const requested=[];let completedBody;
    await page.route('**/api/**',async route=>{
      const u=new URL(route.request().url()),body=route.request().postDataJSON();
      if(u.pathname.endsWith('/self-registration/'+token))return route.fulfill({json:{houseName:'Casa fora do piloto',channels:{whatsapp:true,sms:true}}});
      if(u.pathname.endsWith('/request')){requested.push(body.channel);if(body.channel==='whatsapp')return route.fulfill({status:503,json:{error:'Falha de envio no WhatsApp.'}});return route.fulfill({json:{challengeId:memberId,channel:'sms',retryAfter:60}});}
      if(u.pathname.endsWith('/complete')){completedBody=body;return route.fulfill({json:{success:true,memberId}});}
      if(u.pathname==='/api/auth/filho-login')return route.fulfill({status:503,json:{error:'Sessão simulada indisponível'}});
      return route.fulfill({json:{success:true}});
    });
    await page.goto(origin+'/entrar?cadastro-membro='+token);
    await page.getByLabel('Seu nome',{exact:true}).fill('Maria Silva');
    await page.getByLabel(/Seu WhatsApp/).fill('11999999999');
    await page.getByLabel('Crie sua senha',{exact:true}).fill('TesteForte@2026');
    await page.getByLabel('Confirme sua senha',{exact:true}).fill('TesteForte@2026');
    await page.getByRole('button',{name:'Receber código no WhatsApp',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'Falha de envio no WhatsApp'}).waitFor();
    await page.getByRole('button',{name:'Receber código por SMS',exact:true}).click();
    await page.getByText('Digite o código enviado por SMS para',{exact:false}).waitFor();
    assert.deepEqual(requested,['whatsapp','sms']);
    assert.equal(await page.getByRole('button',{name:'Receber código no WhatsApp (60s)',exact:true}).isDisabled(),true);
    await page.screenshot({path:'artifacts/member-registration-validation/sms-'+width+'.png',fullPage:true});
    await page.getByLabel('Código de confirmação',{exact:true}).fill('123456');
    await page.getByRole('button',{name:'Confirmar e entrar',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'Seu cadastro foi concluído'}).waitFor();
    assert.equal(completedBody.tenantId,undefined);assert.equal(completedBody.channel,undefined);
    console.log('SMS '+width+'px: alternativa após falha do WhatsApp, canal, reenvio e conclusão validados.');
    await context.close();
  }
  const page=await browser.newPage();
  await page.route('**/api/**',route=>route.fulfill({status:404,json:{error:'Este link de cadastro não está disponível.'}}));
  await page.goto(origin+'/entrar?cadastro-membro=invalido');
  await page.getByRole('heading',{name:'Convite indisponível'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Receber código no WhatsApp'}).count(),0);
  console.log('Link inválido: cadastro indisponível. Nenhuma mensagem real enviada.');
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
