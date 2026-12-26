import test from'node:test';import assert from'node:assert/strict';import express from'express';
import{parseReportRequest,ReportError,type ReportCapabilities}from'../lib/reports';
import{buildReportModel,filterReportMembers,financialReport,reportNotes,reportRows,obligationMember,reportHouseDetails}from'../api/lib/reportData';
import{assertReportPermission,registerReportRoutes,recordReportAudit,reportsEnabled}from'../api/lib/reportRoutes';
import{renderReportPdf}from'../api/lib/reportPdf';
const tenant='fad75b91-d2eb-4805-b5a3-c19e8a073bed';
const member='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',event='33333333-3333-4333-8333-333333333333';
const caps:ReportCapabilities={enabled:true,members:true,giras:true,finance:true,notes:true};
const people=[{id:member,tenant_id:tenant,lider_id:tenant,nome:'Érica de Assunção',status:'Ativo',cargo:'Filha',registro:'AX-001',data_entrada:'2025-01-20',data_nascimento:'1990-02-03',notas_sigilosas:'Segredo do titular',whatsapp_phone:'11999999999',email:'erica@example.test'},{id:other,tenant_id:tenant,lider_id:tenant,nome:'Érica de Assunção',status:'Inativo',cargo:'Filha',registro:'AX-002'}];
const obligations=[{id:event,tenant_id:tenant,tipo:'Obrigação',titulo:'Acompanhamento registrado',data:'2026-12-15',hora:'19:00',status_confirmacao:'Programado',descricao:'Conferir orientações.\n=== METADADOS ===\nFILHO_ID:'+member,pdf_storage_path:tenant+'/obrigacoes/'+member+'/doc.pdf'}];
const finance=[{id:'a',tenant_id:tenant,data:'2026-10-01',tipo:'entrada',status:'confirmado',valor:100,categoria:'Doação'},
 {id:'b',tenant_id:tenant,data:'2026-10-10',data_pagamento:'2026-11-05',tipo:'entrada',status:'pago',valor:50,categoria:'Mensalidade',filho_id:member},
 {id:'c',tenant_id:tenant,data:'2026-11-06',tipo:'saida',status:'confirmado',valor:20,categoria:'Estorno'},
 {id:'d',tenant_id:tenant,data:'2026-11-01',data_vencimento:'2026-11-08',tipo:'entrada',status:'pendente',valor:999,categoria:'Mensalidade',filho_id:other},
 {id:'e',tenant_id:tenant,data:'2026-11-01',tipo:'entrada',status:'cancelado',valor:800,categoria:'Doação'}];

test('request accepts only filters and section options, not client totals or injected IDs',()=>{
 assert.throws(()=>parseReportRequest({tenantId:tenant,total:123},'filhos'));
 assert.throws(()=>parseReportRequest({tenantId:tenant,options:{includeNotes:'true'}},'ficha-filho'));
 assert.throws(()=>parseReportRequest({tenantId:tenant,id:'../outro'},'ficha-obrigacao'));
 assert.throws(()=>parseReportRequest({tenantId:tenant,filters:{start:'2026-02-30',end:'2026-03-01'}},'financeiro'));
 assert.throws(()=>parseReportRequest({tenantId:tenant,options:{includeNotes:true}},'filhos'));
});
test('member filters use IDs, accents and the canonical incomplete-data criteria',()=>{
 assert.equal(filterReportMembers(people,{tenantId:tenant,filters:{query:'ERICA',memberFilter:'active'}}).length,1);
 const rows=filterReportMembers(people,{tenantId:tenant,filters:{memberFilter:'debt'}},finance);assert.deepEqual(rows.map(r=>r.id),[other]);
 assert.equal(filterReportMembers(people,{tenantId:tenant,filters:{memberFilter:'data'}}).length,1);
});
test('cash opening, closing and received date match the ledger; pending and cancelled values stay outside cash',()=>{
 const sections=financialReport(finance,'2026-11-01','2026-11-30');assert.deepEqual(sections[0].rows[0],['R$ 100,00','R$ 50,00','R$ 20,00','R$ 130,00']);assert.equal(sections[2].rows.length,2);assert.equal(sections[3].rows.length,1);assert.equal(sections[3].rows[0][0],'08/11/2026');
 assert.throws(()=>financialReport([{...finance[0],data:'2026-02-30'}],'2026-01-01','2026-12-31'));
 assert.throws(()=>financialReport([{...finance[0],valor:'errado'}],'2026-01-01','2026-12-31'));
});
test('confidential notes preserve legacy text and structured notes without raw JSON or invented dates',()=>{
 assert.deepEqual(reportNotes('Anotação antiga')[0],['Notas anteriores','Não informado','Anotação antiga']);
 const notes=reportNotes(JSON.stringify([{title:'Orientação',content:'Conteúdo reservado',createdAt:'2026-11-01'}]));assert.deepEqual(notes[0],['Orientação','01/11/2026','Conteúdo reservado']);assert.equal(reportNotes([{text:'Nota estruturada'}])[0][2],'Nota estruturada');
 assert.ok(!JSON.stringify(reportNotes('{"unknown":"private"}')).includes('"private"'));
 const model=buildReportModel('ficha-filho',{tenantId:tenant,id:member,options:{}},{nome_terreiro:'Teste'},people,obligations,[]);assert.ok(!JSON.stringify(model).includes('Segredo do titular'));
});
test('section permissions remain independent and no delegated grant permits confidential notes',()=>{
 assert.throws(()=>assertReportPermission('ficha-filho',{tenantId:tenant,id:member,options:{includeNotes:true}},{...caps,notes:false}));
 assert.throws(()=>assertReportPermission('ficha-filho',{tenantId:tenant,id:member,options:{includeObligations:true}},{...caps,giras:false}));
 assert.throws(()=>assertReportPermission('filhos',{tenantId:tenant,filters:{memberFilter:'debt'}},{...caps,finance:false}));
 assert.throws(()=>assertReportPermission('filhos',{tenantId:tenant,filters:{sort:'attention'}},{...caps,finance:false}));
 assert.doesNotThrow(()=>assertReportPermission('financeiro',{tenantId:tenant},{...caps,members:false,giras:false}));
 assert.throws(()=>obligationMember({...obligations[0],filho_id:other}));
});

test('house identity uses registered location and public contact without private account fields',()=>{
 const house={nome_terreiro:'Ilê de Validação',bairro_publico:'Centro',cidade_publica:'São Paulo',estado_publico:'SP',whatsapp_publico:'5511999999999',email:'login-privado@example.test',whatsapp:'11988888888'};
 assert.deepEqual(reportHouseDetails(house),['Centro · São Paulo / SP','Contato: (11) 99999-9999']);
 assert.deepEqual(reportHouseDetails(house,{endereco:'Rua das Flores, 100',bairro:'Vila Nova',cidade:'Santo André',estado:'SP',telefone:'1144445555'}),['Rua das Flores, 100','Vila Nova · Santo André / SP','Contato: (11) 4444-5555']);
 assert.deepEqual(reportHouseDetails({email:house.email,whatsapp:house.whatsapp}),[]);
 const model=buildReportModel('filhos',{tenantId:tenant},house,people,[],[]);assert.ok(!JSON.stringify(model).includes(house.email));assert.ok(!JSON.stringify(model).includes(house.whatsapp));
});
test('real A4 PDF embeds Inter, preserves accents and repeats table headers and page numbers',async()=>{
 const model=buildReportModel('filhos',{tenantId:tenant},{nome_terreiro:'Terreiro de Validação',cidade_publica:'São Paulo',estado_publico:'SP',whatsapp_publico:'5511999999999'},people,[],[]);model.sections[0].rows=Array.from({length:180},(_,n)=>[`Érica de Assunção ${n}`,'AX-'+n,'Filha','Ativo','20/01/2025']);
 const bytes=await renderReportPdf(model,new Date('2026-11-30T15:00:00Z'));assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
 const{getDocument,OPS}=await import('pdfjs-dist/legacy/build/pdf.mjs');const task=getDocument({data:new Uint8Array(bytes),useSystemFonts:false});const pdf=await task.promise;assert.ok(pdf.numPages>3);
 for(let n=1;n<=pdf.numPages;n++){const page=await pdf.getPage(n),text=(await page.getTextContent()).items.map((v:any)=>v.str||'').join(' ');assert.match(text,/Relação de filhos/);assert.match(text,/Página/);assert.match(text,/Nome/);assert.match(text,/Gestão de Terreiros/);assert.match(text,/Terreiro de Validação/);assert.match(text,/São Paulo \/ SP/);assert.match(text,/\(11\) 99999-9999/);assert.ok((await page.getOperatorList()).fnArray.filter(op=>op===OPS.paintImageXObject).length>=2,'Tridente no cabeçalho e no rodapé');assert.ok(page.view[2]>page.view[3]);}await task.destroy();
 const long=await renderReportPdf({title:'Ficha',house:'Casa',subtitle:'Teste',reserved:true,landscape:false,sections:[{title:'Anotações',headers:['Nota','Texto'],widths:[1,3],rows:[['Érica','Uma orientação longa. '.repeat(2000)]]}]});const longTask=getDocument({data:new Uint8Array(long)});const longPdf=await longTask.promise;assert.ok(longPdf.numPages>2);const last=await longPdf.getPage(longPdf.numPages);const lastText=(await last.getTextContent()).items.map((v:any)=>v.str||'').join(' ');assert.match(lastText,/orientação longa/);await longTask.destroy();
});

function fixture(){let revisionReads=0,changed=false,permissions:Record<string,string>={members:'visualizar',giras:'visualizar',finance:'visualizar'};const tables:Record<string,any[]>={perfil_lider:[{id:tenant,nome_terreiro:'Casa Teste',is_blocked:false}],subscriptions:[{id:tenant,status:'active',expires_at:'2099-01-01',plan:'premium'}],filhos_de_santo:[...people,{id:event,user_id:other,tenant_id:tenant,lider_id:tenant,status:'Ativo'}],calendario_axe:obligations,financeiro:finance,piloto_coadministradores:[{tenant_id:tenant,filho_id:event,user_id:other,ativo:true,permissoes:permissions}],financeiro_revisoes:[{tenant_id:tenant,revisao:1}]};
 const sb:any={from(table:string){let rows=structuredClone(tables[table]||[]),limit=10000,after='';const q:any={select:()=>q,eq:(key:string,v:any)=>{rows=rows.filter(r=>r[key]===v);return q;},or:(scope:string)=>{const id=scope.match(/\.eq\.([^,]+)/)?.[1];rows=rows.filter(r=>r.tenant_id===id||r.lider_id===id);return q;},order:()=>q,limit:(n:number)=>{limit=n;return q;},gt:(_k:string,v:string)=>{after=v;return q;},maybeSingle:async()=>{if(table==='financeiro_revisoes'&&changed&&++revisionReads>1)return{data:{revisao:2},error:null};return{data:rows[0]||null,error:null};},then:(resolve:any,reject:any)=>Promise.resolve({data:rows.filter(r=>!after||r.id>after).sort((a,b)=>String(a.id).localeCompare(String(b.id))).slice(0,limit),error:null}).then(resolve,reject)};return q;}};
 return{sb,change:()=>{changed=true;revisionReads=0;},tables,permissions};
}
test('HTTP generation authenticates, respects the global switch, denies private sections, and rejects changing financial snapshots',async()=>{
 const f=fixture(),app=express();app.use(express.json());let enabled=true;const audit:any[]=[];
 f.tables.terreiros_diretorio=[{claimed_by_tenant_id:other,endereco:'ENDEREÇO DE OUTRA CASA'},{claimed_by_tenant_id:tenant,endereco:'Rua da Casa Autorizada, 100',cidade:'São Paulo',estado:'SP'}];
 registerReportRoutes(app,{supabaseAdmin:f.sb,enabled:()=>enabled,verify:async req=>req.headers.authorization?{id:req.headers.authorization==='delegate'?other:tenant} as any:null,audit:async event=>{const {req,...record}=event;audit.push(record);}});
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const base='http://127.0.0.1:'+(server.address()as any).port;
 const post=(kind:string,body:any,auth='owner')=>fetch(base+'/api/v1/relatorios/'+kind,{method:'POST',headers:{...(auth?{Authorization:auth}:{}),'Content-Type':'application/json'},body:JSON.stringify(body)});
 try{
  assert.equal((await post('filhos',{tenantId:tenant},'')).status,401);
  assert.equal((await post('filhos',{tenantId:other})).status,403);enabled=false;assert.equal((await post('filhos',{tenantId:tenant})).status,403);enabled=true;
  for(const[kind,extra]of[['filhos',{}],['ficha-filho',{id:member}],['ficha-obrigacao',{id:event}],['financeiro',{filters:{start:'2026-11-01',end:'2026-11-30'}}]]as const){const r=await post(kind,{tenantId:tenant,...extra});assert.equal(r.status,200,await r.clone().text());assert.match(r.headers.get('content-type')||'',/application\/pdf/);const bytes=Buffer.from(await r.arrayBuffer());assert.equal(bytes.subarray(0,5).toString(),'%PDF-');if(kind==='filhos'){const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),task=getDocument({data:new Uint8Array(bytes)}),pdf=await task.promise,page=await pdf.getPage(1),text=(await page.getTextContent()).items.map((v:any)=>v.str||'').join(' ');assert.match(text,/Rua da Casa Autorizada, 100/);assert.ok(!text.includes('OUTRA CASA'));await task.destroy();}}
  assert.equal((await post('ficha-filho',{tenantId:tenant,id:member,options:{includeNotes:true}},'delegate')).status,403);
  const ownNotes=await post('ficha-filho',{tenantId:tenant,id:member,options:{includeNotes:true}});assert.equal(ownNotes.status,200);assert.ok(audit.some(e=>e.metadata.reserved));assert.ok(!JSON.stringify(audit).includes('Segredo'));
  delete f.permissions.finance;const capsResponse=await fetch(base+'/api/v1/relatorios/capabilities?tenantId='+tenant,{headers:{Authorization:'delegate'}});const permissionCaps=await capsResponse.json();assert.equal(permissionCaps.finance,false);assert.equal(permissionCaps.members,true);assert.equal(permissionCaps.notes,false);assert.equal((await post('financeiro',{tenantId:tenant,filters:{start:'2026-11-01',end:'2026-11-30'}},'delegate')).status,403);f.permissions.finance='visualizar';
  f.change();const conflict=await post('financeiro',{tenantId:tenant,filters:{start:'2026-11-01',end:'2026-11-30'}});assert.equal(conflict.status,409);assert.equal((await conflict.json()).code,'FINANCE_SNAPSHOT_CHANGED');
 }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});
test('pagination reads beyond the first page and refuses ambiguous cross-house rows',async()=>{
 const f=fixture();f.tables.filhos_de_santo=Array.from({length:1201},(_,i)=>({id:String(i).padStart(5,'0'),tenant_id:tenant,lider_id:tenant}));assert.equal((await reportRows(f.sb,'filhos_de_santo',tenant)).length,1201);
 f.tables.filhos_de_santo.push({id:'99999',tenant_id:other,lider_id:tenant});await assert.rejects(reportRows(f.sb,'filhos_de_santo',tenant),ReportError);
});

test('audit failure prevents delivery without copying private record content',async()=>{const sb:any={from:()=>({insert:async()=>({error:{code:'unavailable'}})})};await assert.rejects(recordReportAudit(sb,{eventType:'report.generated',tenantId:tenant,userId:tenant,metadata:{reserved:true}}),(error:any)=>error.code==='REPORT_AUDIT_UNAVAILABLE');});

test('general reports switch takes precedence over the compatibility flag',()=>{
 assert.equal(reportsEnabled({}),false);assert.equal(reportsEnabled({REPORTS_ENABLED:'true'}),true);
 assert.equal(reportsEnabled({REPORTS_PILOT_ENABLED:'true'}),true);
 assert.equal(reportsEnabled({REPORTS_ENABLED:'false',REPORTS_PILOT_ENABLED:'true'}),false);
});

test('another house can generate all four documents while cross-house, private notes and subscription guards stay enforced',async()=>{
 const second='77777777-7777-4777-8777-777777777777',child='55555555-5555-4555-8555-555555555555',obligation='66666666-6666-4666-8666-666666666666',f=fixture();
 f.tables.perfil_lider.push({id:second,nome_terreiro:'Casa Segunda',is_blocked:false});f.tables.subscriptions.push({id:second,status:'active',expires_at:'2099-01-01',plan:'premium'});
 f.tables.filhos_de_santo.push({...people[0],id:child,tenant_id:second,lider_id:second,nome:'Consulente da Segunda Casa',notas_sigilosas:'RESERVADO DA SEGUNDA CASA'});
 f.tables.calendario_axe.push({...obligations[0],id:obligation,tenant_id:second,descricao:'Orientação da segunda casa.\n=== METADADOS ===\nFILHO_ID:'+child,pdf_storage_path:null});
 f.tables.financeiro.push({...finance[0],id:'second-finance',tenant_id:second,lider_id:second});f.tables.financeiro_revisoes.push({tenant_id:second,revisao:1});
 const app=express();app.use(express.json());const audit:any[]=[];
 registerReportRoutes(app,{supabaseAdmin:f.sb,enabled:()=>true,verify:async req=>({id:req.headers.authorization==='second'?second:req.headers.authorization==='delegate'?other:tenant} as any),audit:async event=>{audit.push({user:event.userId,tenant:event.tenantId,reserved:event.metadata?.reserved});}});
 const savedProxy=process.env.TRUST_LOCAL_PROXY_CLIENT_IP;process.env.TRUST_LOCAL_PROXY_CLIENT_IP='1';
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const base='http://127.0.0.1:'+(server.address()as any).port;
 const headers={Authorization:'second','Content-Type':'application/json','x-axecloud-client-ip':'192.0.2.44'};
 const post=(kind:string,input:any={},auth='second')=>fetch(base+'/api/v1/relatorios/'+kind,{method:'POST',headers:{...headers,Authorization:auth},body:JSON.stringify({tenantId:second,...input})});
 try{
  const capsResponse=await fetch(base+'/api/v1/relatorios/capabilities?tenantId='+second,{headers}),capabilities=await capsResponse.json();assert.equal(capsResponse.status,200);assert.equal(capabilities.enabled,true);assert.equal(capabilities.finance,true);
  for(const[kind,extra]of[['filhos',{}],['ficha-filho',{id:child}],['ficha-obrigacao',{id:obligation}],['financeiro',{filters:{start:'2026-11-01',end:'2026-11-30'}}]]as const){
   const response=await post(kind,extra);assert.equal(response.status,200,await response.clone().text());const{getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),task=getDocument({data:new Uint8Array(await response.arrayBuffer())}),pdf=await task.promise;
   try{for(let n=1;n<=pdf.numPages;n++){const page=await pdf.getPage(n),text=(await page.getTextContent()).items.map((v:any)=>v.str||'').join(' ');assert.match(text,/Casa Segunda/);assert.ok(!text.includes('Casa Teste'));assert.ok(!text.includes('RESERVADO DA SEGUNDA CASA'));}}finally{await task.destroy();}
  }
  assert.equal((await post('filhos',{},'owner')).status,403);assert.equal((await post('filhos',{},'delegate')).status,403);
  assert.equal((await post('ficha-filho',{id:member})).status,404);
  const foreignCaps=await fetch(base+'/api/v1/relatorios/capabilities?tenantId='+second,{headers:{...headers,Authorization:'owner'}});assert.equal(foreignCaps.status,403);
  const subscription=f.tables.subscriptions.find(s=>s.id===second)!;subscription.status='expired';subscription.expires_at='2020-01-01';assert.equal((await post('filhos')).status,403);
  subscription.plan='cortesia';assert.equal((await post('filhos')).status,200,'lifetime plans preserve their access rule');
  assert.ok(audit.every(entry=>entry.user===second&&entry.tenant===second&&!entry.reserved));
 }finally{if(savedProxy===undefined)delete process.env.TRUST_LOCAL_PROXY_CLIENT_IP;else process.env.TRUST_LOCAL_PROXY_CLIENT_IP=savedProxy;server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});

