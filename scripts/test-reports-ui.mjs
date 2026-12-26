import {buildReportModel} from '../api/lib/reportData.ts';
import {renderReportPdf} from '../api/lib/reportPdf.ts';
import {createServer} from 'node:http';import path from 'node:path';
import{chromium}from'playwright';import assert from'node:assert/strict';import fs from'node:fs/promises';
const managerDist=path.resolve('artifacts/pilot-release-20261101/dist');
const appDist=path.resolve(process.env.CARE_APP_BUILD_DIR||(await fs.stat('dist/index.html').catch(()=>null)?'dist':'artifacts/care-app-build'));
for(const file of[path.join(managerDist,'index.html'),path.join(appDist,'index.html')])await fs.access(file).catch(()=>{throw Error('Compile o painel e a aplicação antes deste teste. CARE_APP_BUILD_DIR permite indicar outro build público.');});
const mime={'.mjs':'text/javascript','.wasm':'application/wasm','.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{const u=new URL(req.url,'http://localhost');let file;
if(u.pathname==='/dashboard')file=path.join(managerDist,'index.html');
else if(u.pathname.startsWith('/assets/pilot-20261101/'))file=path.join(managerDist,u.pathname.slice('/assets/pilot-20261101/'.length));
else if(u.pathname.startsWith('/consulente/'))file=path.join(appDist,'index.html');
else file=path.join(appDist,u.pathname);
try{res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.end(await fs.readFile(file));}catch{res.writeHead(404).end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
const tenant=process.env.REPORT_UI_TENANT||'fad75b91-d2eb-4805-b5a3-c19e8a073bed';const browser=await chromium.launch({headless:true});await fs.mkdir('artifacts/reports',{recursive:true});
const member='11111111-1111-4111-8111-111111111111',event='33333333-3333-4333-8333-333333333333';
const people=[{id:member,tenant_id:tenant,lider_id:tenant,nome:'Érica de Assunção',cargo:'Filha de santo',status:'Ativo',registro:'AX-001',data_nascimento:'1990-03-05',data_entrada:'2024-01-01',whatsapp_phone:'11999999999',email:'erica@example.test',created_at:'2026-01-01T12:00:00Z',updated_at:'2026-11-30T12:00:00Z',notas_sigilosas:'Registro reservado de validação'}];
const events=[{id:event,tenant_id:tenant,tipo:'Obrigação',titulo:'Acompanhamento individual',data:'2026-12-10',hora:'19:00',status_confirmacao:'Programado',descricao:'Orientações registradas pela casa.\n=== METADADOS ===\nFILHO_ID:'+member}];
const finance=[{id:'22222222-2222-4222-8222-222222222222',tenant_id:tenant,tipo:'entrada',status:'confirmado',valor:120,categoria:'Doação',data:'2026-11-20',descricao:'Doação registrada'}];
let calls=[],failOnce=true,delegated=false;
async function checkMemberProfile(page,width){
 const profile=page.locator('.is-member-profile');await profile.waitFor();
 assert.equal(await page.getByRole('button',{name:'Novo membro',exact:true}).isVisible(),false);
 assert.equal(await profile.locator('.m-profile-actions').getByRole('button',{name:'Ficha em PDF',exact:true}).count(),1);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 assert.equal(await profile.locator('.m-profile-management').evaluate(el=>el.open),false);
 assert.deepEqual(await profile.locator('.m-member-profile-details > section h3').allTextContents(),['Informações pessoais','Vínculo com a casa']);
 await page.screenshot({path:`artifacts/reports/perfil-organizado-${width}.png`,fullPage:true});
 const sections=profile.getByRole('group',{name:'Seções do perfil',exact:true});
 for(const [name,title]of[['Evolução espiritual','Evolução espiritual'],['Financeiro','Mensalidades e consumo'],['Anotações','Anotações da zeladoria'],['Dados cadastrais','Informações pessoais']]){await sections.getByRole('button',{name,exact:true}).click();try{await profile.getByRole('heading',{name:title,exact:true}).waitFor();}catch(error){await page.screenshot({path:'artifacts/member-profile/debug-tabs.png',fullPage:true});console.log('PROFILE_TAB_DEBUG',await profile.innerText());throw error;}}
 await profile.locator('.m-profile-management > summary').focus();await page.keyboard.press('Enter');
 await profile.getByRole('button',{name:'Configurar acesso de gestão',exact:true}).waitFor();
 await profile.locator('.m-profile-management > summary').click();
 for(const [action,close]of[['Editar perfil','Fechar cadastro'],['Senha e acesso','Fechar acesso'],['Excluir membro','Manter membro']]){await profile.getByRole('button',{name:action,exact:true}).click();await page.getByRole('dialog').waitFor();await page.getByRole('button',{name:close,exact:true}).click();}
}
async function assertPreviewFits(page,width){
 await page.waitForFunction(()=>{
  const host=document.querySelector('.report-dialog .ac-pdf-scroll'),sheet=host?.querySelector('.page'),canvas=sheet?.querySelector('canvas');
  if(!host||!sheet||!canvas)return false;
  const h=host.getBoundingClientRect(),p=sheet.getBoundingClientRect();
  return p.width>0&&p.height>0&&p.left>=h.left-2&&p.right<=h.right+2&&p.top>=h.top-2&&p.bottom<=h.bottom+2;
 },{},{timeout:20000});
 const size=await page.getByRole('dialog').evaluate(el=>({width:el.clientWidth,height:el.clientHeight,scroll:el.scrollHeight,stage:el.querySelector('.ac-pdf-stage').getBoundingClientRect().height}));
 assert.ok(size.scroll<=size.height+1,'A prévia não deve exigir rolagem da janela');
 assert.ok(size.width>=width*.8,'A prévia deve ocupar a largura da tela');
 assert.ok(size.stage>=900*(width>640?.65:.5),'A página deve ter a maior parte da altura disponível');
 assert.equal(await page.getByRole('combobox',{name:'Ajuste de zoom',exact:true}).inputValue(),'page-fit');
}
try{for(const width of(process.env.REPORT_UI_MOBILE_ONLY?[390]:[1440,390])){failOnce=true;delegated=false;const context=await browser.newContext({viewport:{width,height:900}});context.setDefaultTimeout(15000);const errors=[];await context.addInitScript(tenant=>{window.addEventListener('error',event=>{const target=event.target;if(target?.tagName==='SCRIPT'||target?.tagName==='LINK')console.log('ASSETERROR',target.src||target.href);},true);window.__AXECLOUD_RUNTIME__={supabaseUrl:'https://care-fixture.supabase.co',supabaseAnonKey:'fixture-anon'};localStorage.setItem('axecloud-auth-token',JSON.stringify({access_token:'fixture-token',refresh_token:'fixture-refresh',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:tenant,email:'test@example.test',app_metadata:{},user_metadata:{}}}));},tenant);
const page=await context.newPage();page.on('pageerror',e=>{errors.push(e.message);console.log('JSERROR',e.message);});page.on('requestfailed',r=>console.log('REQUESTFAILED',r.url(),r.failure()?.errorText));page.on('console',m=>{if(m.text().startsWith('ASSETERROR'))console.log(m.text());});page.on('response',r=>{if(r.status()>=400&&!(r.status()===401&&r.url().endsWith('/session')))console.log('HTTPERROR',r.status(),r.url());});
await context.route('**/*',async route=>{const u=new URL(route.request().url()),path=u.pathname;
 if(u.hostname==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:''});
 if(['js.sentry-cdn.com','www.googletagmanager.com'].includes(u.hostname))return route.fulfill({contentType:'text/javascript',body:''});
 if(path==='/api/children')return route.fulfill({json:{data:people}});
 if(path==='/api/events')return route.fulfill({json:{data:events}});
 if(path==='/api/transactions')return route.fulfill({json:{data:finance,offset:Number(u.searchParams.get('offset')||0),hasMore:false,ledgerRevision:'v1:1'}});
 if(path==='/api/v1/relatorios/capabilities')return route.fulfill({json:{enabled:true,members:true,giras:!delegated,finance:!delegated,notes:!delegated}});
 if(path.startsWith('/api/v1/relatorios/')){const body=route.request().postDataJSON(),kind=path.split('/').pop();calls.push({kind,...body});if(failOnce){failOnce=false;return route.fulfill({status:409,json:{error:'O financeiro mudou. Gere o documento novamente.'}});}const pdf=await renderReportPdf(buildReportModel(kind,body,{nome_terreiro:'Casa Teste'},people,events,finance));return route.fulfill({status:200,contentType:'application/pdf',body:pdf});}
 if(path==='/api/tenant-info')return route.fulfill({json:{tenant_id:tenant,role:'admin',status:'active',nome:'Titular Teste',nome_terreiro:'Teste',plan:'premium'}});
 if(path==='/api/study-video/access')return route.fulfill({json:{enabled:true,room:null}});
 if(path==='/api/public-config')return route.fulfill({json:{supabaseUrl:'https://care-fixture.supabase.co',supabaseAnonKey:'fixture-anon'}});if(path.startsWith('/api/'))return route.fulfill({json:{data:[],enabled:false}});
 if(u.hostname==='care-fixture.supabase.co')return route.fulfill({json:[]});
 if(u.hostname!=='127.0.0.1')return route.abort();return route.continue();});
await page.goto(origin+'/dashboard#children',{waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'Agora não',exact:true}).waitFor({timeout:4000}).then(()=>page.getByRole('button',{name:'Agora não',exact:true}).click()).catch(()=>{});
const listReport=page.locator('.m-section-head .report-list-actions').getByRole('button',{name:'Relatório PDF',exact:true});await listReport.waitFor({timeout:25000});await page.screenshot({path:`artifacts/reports/lista-botao-${width}.png`,fullPage:true});await listReport.click();
await page.getByLabel('Incluir telefone',{exact:true}).check();await page.getByRole('button',{name:'Gerar PDF',exact:true}).click();await page.getByRole('alert').filter({hasText:'O financeiro mudou.'}).waitFor();assert.equal(await page.getByLabel('Incluir telefone',{exact:true}).isChecked(),true);
await page.getByRole('button',{name:'Gerar PDF',exact:true}).click();await page.getByRole('link',{name:'Baixar PDF',exact:true}).waitFor();await page.locator('.ac-pdf-reader canvas').first().waitFor({timeout:20000});await assertPreviewFits(page,width);assert.equal(calls.at(-1).options.includePhone,true);assert.equal(await page.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
await assertPreviewFits(page,width);await page.screenshot({path:`artifacts/reports/lista-${width}.png`,fullPage:true});
const downloading=page.waitForEvent('download');await page.getByRole('link',{name:'Baixar PDF',exact:true}).click();const download=await downloading;assert.equal(download.suggestedFilename(),'axecloud-filhos.pdf');await download.saveAs('artifacts/reports/download-filhos.pdf');
await page.evaluate(()=>{window.open=()=>null;});await page.getByRole('button',{name:/Abrir para imprimir/}).click();await page.getByText(/O navegador bloqueou a abertura/).waitFor();
await page.keyboard.press('Tab');assert.equal(await page.getByRole('dialog').evaluate(el=>el.contains(document.activeElement)),true);await page.getByRole('button',{name:'Fechar janela',exact:true}).click();
await page.getByRole('button',{name:'Abrir perfil de Érica de Assunção',exact:true}).click();await checkMemberProfile(page,width);await page.getByRole('button',{name:'Ficha em PDF',exact:true}).click();assert.equal(await page.getByLabel('Incluir anotações sigilosas',{exact:false}).isChecked(),false);await page.getByLabel('Incluir anotações sigilosas',{exact:false}).check();await page.getByRole('button',{name:'Gerar PDF',exact:true}).click();await page.locator('.ac-pdf-reader canvas').first().waitFor({timeout:20000});await assertPreviewFits(page,width);await page.screenshot({path:`artifacts/reports/ficha-${width}.png`,fullPage:true});await page.getByRole('button',{name:'Preparar outro PDF',exact:true}).click();assert.equal(await page.getByLabel('Incluir anotações sigilosas',{exact:false}).isChecked(),false);await page.getByRole('button',{name:'Fechar janela',exact:true}).click();
for(const [tab,label,kind]of[['obligations','Imprimir ficha','ficha-obrigacao'],['financial','Imprimir / gerar PDF','financeiro']]){
 await page.goto(origin+'/dashboard#'+tab,{waitUntil:'domcontentloaded'});await page.getByRole('button',{name:label,exact:true}).waitFor({timeout:25000});await page.getByRole('button',{name:label,exact:true}).click();await page.getByRole('button',{name:'Gerar PDF',exact:true}).click();await page.locator('.ac-pdf-reader canvas').first().waitFor({timeout:20000});await assertPreviewFits(page,width);assert.equal(calls.at(-1).kind,kind);assert.equal(await page.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);await page.screenshot({path:`artifacts/reports/${kind}-${width}.png`,fullPage:true});await page.getByRole('button',{name:'Fechar janela',exact:true}).click();
}
delegated=true;await page.goto(origin+'/dashboard?reports-delegated=1#children',{waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'Abrir perfil de Érica de Assunção',exact:true}).waitFor({timeout:25000});await page.getByRole('button',{name:'Abrir perfil de Érica de Assunção',exact:true}).click();await checkMemberProfile(page,width);await page.getByRole('button',{name:'Ficha em PDF',exact:true}).click();assert.equal(await page.getByLabel('Evolução espiritual registrada',{exact:true}).isDisabled(),true);assert.equal(await page.getByLabel('Obrigações e orientações',{exact:true}).isDisabled(),true);await page.getByText('Anotações sigilosas não estão disponíveis neste acesso.',{exact:true}).waitFor();await page.getByRole('button',{name:'Fechar janela',exact:true}).click();
assert.deepEqual(errors,[]);console.log('PASS reports '+width+'px: lista, ficha, obrigação, financeiro, prévia real, download, impressão e recuperação');await context.close();
}}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}





