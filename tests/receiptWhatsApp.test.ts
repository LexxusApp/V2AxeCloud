import test from 'node:test';
import {configureWhatsAppDeliveryTracking} from '../api/lib/whatsappDeliveryTracking';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {dispatchReceiptWhatsApp,handleReceiptWhatsAppInbound,receiptWhatsAppButton,retryFailedReceiptWhatsApp} from '../api/lib/receiptWhatsApp';
import {sendReceiptWhatsAppMedia} from '../api/lib/receiptWhatsAppMedia';
import {receiptSignedUrl} from '../api/lib/receiptSignedUrl';
import {validateReceiptFile} from '../api/lib/receiptReviewRoutes';

const id=randomUUID();
const inbound=(action='approve')=>({from:'5511900000000',contactName:'Owner',externalId:'wamid.reply',timestampMs:Date.now(),body:'Dar baixa',messageType:'button',raw:{type:'button',button:{payload:`acrec:${action}:${id}`,text:'Dar baixa'},context:{id:'wamid.notice'}}});
function queue(status='em_analise'){
 const patches:any[]=[],item={id,envio_id:randomUUID(),tenant_id:randomUUID(),attempts:1};
 const rows:any={mensalidade_comprovante_envios:{id:item.envio_id,tenant_id:item.tenant_id,filho_id:randomUUID(),financeiro_id:randomUUID(),status},
  filhos_de_santo:{nome:'Marcos'},financeiro:{valor:200,data:'2026-11-10',data_vencimento:'2026-11-10',mensalidade_multa:null},perfil_lider:{nome_terreiro:'Casa Exemplo'}};
 const sb:any={rpc:async(name:string)=>({data:name==='receipt_whatsapp_claim'?item:{actor:item.tenant_id,phone:'5511900000000'},error:null}),from(name:string){let patch:any;const b:any={select(){return b},update(value:any){patch=value;return b},eq(){return b},async maybeSingle(){return{data:rows[name],error:null}},then(resolve:any){if(patch)patches.push(patch);resolve({error:null})}};return b;}};
 return {sb,patches,item};
}
function metaEnv(t:any){const tracking:any={from(table:string){const q:any={insert(){return q},update(){return q},select(){return q},eq(){return q},single:async()=>({data:{id:randomUUID(),status:'sending'}}),maybeSingle:async()=>({data:table==='whatsapp_config'?{metadata:{preferences:{}}}:null}),then(resolve:any){resolve({error:null})}};return q;}};configureWhatsAppDeliveryTracking(tracking);t.after(()=>configureWhatsAppDeliveryTracking(null as any));const old={WA_META_TOKEN:process.env.WA_META_TOKEN,WA_PHONE_NUMBER_ID:process.env.WA_PHONE_NUMBER_ID,WA_META_APP_SECRET:process.env.WA_META_APP_SECRET};process.env.WA_META_TOKEN='unit-token';process.env.WA_PHONE_NUMBER_ID='unit-phone';process.env.WA_META_APP_SECRET='unit-app-secret';t.after(()=>{for(const[key,value]of Object.entries(old))if(value===undefined)delete process.env[key];else process.env[key]=value;});}

test('only actual button payloads identify receipts; plain text and forged labels do not',()=>{
 assert.deepEqual(receiptWhatsAppButton(inbound().raw),{action:'approve',id});
 assert.deepEqual(receiptWhatsAppButton({type:'interactive',interactive:{button_reply:{id:`acrec:view:${id}`}}}),{action:'view',id});
 for(const raw of [{type:'text',text:{body:`acrec:approve:${id}`}},{type:'button',button:{text:'Dar baixa'}},{type:'button',button:{payload:'acrec:approve:invalid'}}])assert.equal(receiptWhatsAppButton(raw),null);
});
test('receipt notification includes exact debt amount, two quick replies and a bound ticket',async t=>{
 metaEnv(t);let sent:any;t.mock.method(globalThis,'fetch',async(_url:any,init:any)=>{sent=JSON.parse(init.body);return Response.json({messages:[{id:'wamid.sent'}]});});
 const q=queue();assert.equal(await dispatchReceiptWhatsApp(q.sb),true);
 assert.equal(sent.template.name,'axecloud_comprovante_mensalidade_zelador_v1');assert.equal(sent.to,'5511900000000');
 assert.equal(sent.template.components[0].parameters[3].text,'R$ 200,00');
 assert.deepEqual(sent.template.components.slice(1).map((c:any)=>c.parameters[0].payload),[`acrec:view:${id}`,`acrec:approve:${id}`]);
 assert.equal(q.patches.at(-1).status,'accepted');assert.equal(q.patches.at(-1).message_id,'wamid.sent');
});
test('lost provider response stays uncertain; a definite template refusal can retry',async t=>{
 metaEnv(t);let lost=true;t.mock.method(globalThis,'fetch',async()=>{if(lost)throw new TypeError('Network lost');return Response.json({error:{code:132001,message:'Template unavailable'}},{status:400});});
 let q=queue();await dispatchReceiptWhatsApp(q.sb);assert.equal(q.patches.at(-1).status,'unknown');
 lost=false;q=queue();await dispatchReceiptWhatsApp(q.sb);assert.equal(q.patches.at(-1).status,'queued');
});
test('a receipt decided in-app before dispatch does not send an outdated review request',async t=>{
 metaEnv(t);t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected provider call');});const q=queue('aceito');await dispatchReceiptWhatsApp(q.sb);assert.equal(q.patches.at(-1).status,'skipped');
});
test('WhatsApp approval delegates to the atomic RPC and notifies only a newly paid debt',async()=>{
 const calls:any[]=[],texts:string[]=[],notices:any[]=[];let replay=false;
 const sb:any={rpc:async(name:string,args:any)=>{calls.push({name,args});return{data:{status:'paid',replayed:replay,tenant_id:'owner',filho_id:'child',nome:'Marcos',valor:200,competencia:'2026-11-10'},error:null}}};
 const deps:any={sendText:async(_to:string,text:string)=>{texts.push(text);return{}},notifyMember:async(_sb:any,params:any)=>{notices.push(params)}};
 await handleReceiptWhatsAppInbound(sb,inbound(),deps);assert.equal(calls[0].name,'receipt_whatsapp_action');assert.equal(calls[0].args.p_context,'wamid.notice');assert.equal(calls[0].args.p_phone,'5511900000000');assert.match(texts[0],/Baixa confirmada/);assert.equal(notices.length,1);
 replay=true;await handleReceiptWhatsAppInbound(sb,inbound(),deps);assert.equal(notices.length,1);
});
test('acknowledgement delivery failure never misreports a committed payment as failed',async()=>{
 let notified=0;const sb:any={rpc:async()=>({data:{status:'paid',replayed:false,tenant_id:'owner',filho_id:'child',nome:'Marcos',valor:200,competencia:'2026-11-10'}})};
 await handleReceiptWhatsAppInbound(sb,inbound(),{sendText:async()=>{throw Error('Transport lost')},notifyMember:async()=>{notified++;}});assert.equal(notified,1);
});
test('view sends only the RPC-authorized private file, without paying; webhook replay does not resend it',async()=>{
 let replay=false;const files:any[]=[],sb:any={rpc:async()=>({data:{status:'file',replayed:replay,storage_path:'owner/member/file.pdf',mime_type:'application/pdf',nome:'Marcos',competencia:'2026-11-10'}})};
 const deps:any={sendFile:async(...args:any[])=>{files.push(args);return'wamid.file'},sendText:async()=>({}),notifyMember:async()=>{throw Error('Viewing must not notify payment')}};
 await handleReceiptWhatsAppInbound(sb,inbound('view'),deps);assert.equal(files[0][2],'owner/member/file.pdf');assert.equal(files[0][3],'application/pdf');replay=true;await handleReceiptWhatsAppInbound(sb,inbound('view'),deps);assert.equal(files.length,1);
});
test('unauthorized owner and changed amount never access the file or issue a payment confirmation',async()=>{
 let mode='unauthorized';const texts:string[]=[],sb:any={rpc:async()=>mode==='unauthorized'?{error:{code:'42501'}}:{data:{status:'amount_changed',replayed:false}}};
 const deps:any={sendText:async(_to:string,text:string)=>{texts.push(text);return{}},sendFile:async()=>{throw Error('Not authorized')},notifyMember:async()=>{throw Error('Not paid')}};
 await handleReceiptWhatsAppInbound(sb,inbound(),deps);assert.match(texts.at(-1)!,/só pode ser usado/);mode='changed';await handleReceiptWhatsAppInbound(sb,inbound(),deps);assert.match(texts.at(-1)!,/valor da mensalidade mudou/);
});
test('private signed files keep their signature while replacing the internal SDK origin',()=>{
 const url=receiptSignedUrl('http://127.0.0.1:8000/storage/v1/object/sign/mensalidade-comprovantes/owner/file.pdf?token=private-signature','https://supabase.axecloud.com.br');assert.equal(new URL(url).host,'supabase.axecloud.com.br');assert.equal(new URL(url).searchParams.get('token'),'private-signature');assert.throws(()=>receiptSignedUrl('http://127.0.0.1:8000/file',''));
});
test('PDF accepts an actual bounded PDF envelope; mislabeled or truncated content is rejected',async()=>{
 assert.equal(await validateReceiptFile(Buffer.from('%PDF-1.4\nminimal QA\n%%EOF'),'application/pdf'),'application/pdf');
 await assert.rejects(()=>validateReceiptFile(Buffer.from('not pdf'),'application/pdf'));await assert.rejects(()=>validateReceiptFile(Buffer.from('%PDF-1.4 truncated'),'application/pdf'));
});
test('private PDF media uploads bytes to Meta and sends the document ID rather than a public receipt URL',async t=>{
 metaEnv(t);const calls:any[]=[],sb:any={storage:{from:(bucket:string)=>{assert.equal(bucket,'mensalidade-comprovantes');return{download:async(path:string)=>{assert.equal(path,'owner/receipt.pdf');return{data:new Blob(['%PDF-1.4\nQA\n%%EOF'],{type:'application/pdf'}),error:null}}}}}};
 t.mock.method(globalThis,'fetch',async(url:any,init:any)=>{calls.push({url,init});return Response.json(calls.length===1?{id:'meta-media-id'}:{messages:[{id:'wamid.document'}]});});
 assert.equal(await sendReceiptWhatsAppMedia(sb,'5511900000000','owner/receipt.pdf','application/pdf','Comprovante'), 'wamid.document');
 assert.ok(calls[0].init.body instanceof FormData);const sent=JSON.parse(calls[1].init.body);assert.equal(sent.type,'document');assert.equal(sent.document.id,'meta-media-id');assert.equal(sent.document.link,undefined);
});

test('delivery retry requires a confirmed provider failure and never retries delivered receipts',async()=>{
 let status='delivered';const patches:any[]=[];const sb:any={from(table:string){let patch:any;const q:any={select(){return q},eq(){return q},update(v:any){patch=v;return q},maybeSingle:async()=>({data:table==='whatsapp_deliveries'?{status}:{id,attempts:1}}),then(resolve:any){if(patch)patches.push(patch);resolve({error:null});}};return q;}};
 await retryFailedReceiptWhatsApp(sb,'wamid.notice');assert.equal(patches.length,0);status='failed';await retryFailedReceiptWhatsApp(sb,'wamid.notice');assert.equal(patches[0].status,'queued');
});

test('notifications wait for a configured Meta signature secret rather than publishing unusable buttons',async t=>{
 metaEnv(t);const fallback=process.env.META_APP_SECRET;delete process.env.WA_META_APP_SECRET;delete process.env.META_APP_SECRET;t.after(()=>{if(fallback===undefined)delete process.env.META_APP_SECRET;else process.env.META_APP_SECRET=fallback;});
 assert.equal(await dispatchReceiptWhatsApp({rpc:async()=>{throw Error('Must not claim before webhook configuration')}} as any),false);
});
test('WebP receipts are converted into a WhatsApp-compatible image without exposing a storage URL',async t=>{
 metaEnv(t);const sharp=(await import('sharp')).default,bytes=await sharp({create:{width:200,height:100,channels:3,background:'#f5f5f5'}}).webp().toBuffer();let calls=0;const sb:any={storage:{from:()=>({download:async()=>({data:new Blob([new Uint8Array(bytes)],{type:'image/webp'})})})}};
 t.mock.method(globalThis,'fetch',async(_url:any,init:any)=>{calls++;if(calls===1){const file=init.body.get('file');assert.equal(file.type,'image/png');assert.ok(file.size<=5*1024*1024);return Response.json({id:'converted-media'});}const data=JSON.parse(init.body);assert.equal(data.type,'image');assert.equal(data.image.id,'converted-media');assert.equal(data.image.link,undefined);return Response.json({messages:[{id:'wamid.image'}]});});
 assert.equal(await sendReceiptWhatsAppMedia(sb,'5511900000000','owner/proof.webp','image/webp','Comprovante'),'wamid.image');
});
test('canonical Meta proxy preserves signed raw bytes and targets the VPS webhook alias',async t=>{
 const worker=(await import('../cloudflare/pilot-interface-worker.js')).default;const raw=JSON.stringify({object:'whatsapp_business_account',entry:[],qa:'ação de conferência'},null,2);let calls=0;
 t.mock.method(globalThis,'fetch',async(input:any)=>{calls++;assert.equal(new URL(input.url).pathname,'/api/whatsapp/webhook');assert.equal(new URL(input.url).search,'?fixture=1');assert.equal(input.headers.get('x-hub-signature-256'),'sha256=fixture');assert.equal(await input.text(),raw);return new Response('OK');});
 const result=await worker.fetch(new Request('https://axecloud.com.br/webhook/meta?fixture=1',{method:'POST',headers:{'Content-Type':'application/json','X-Hub-Signature-256':'sha256=fixture'},body:raw}),{API_ORIGIN:'vps'});assert.equal(result.status,200);assert.equal(await result.text(),'OK');assert.equal(calls,1);
});

test('Meta-confirmed recipient identity is bound separately from the registered contact',async t=>{
 metaEnv(t);t.mock.method(globalThis,'fetch',async()=>Response.json({contacts:[{input:'5511900000000',wa_id:'551100000000'}],messages:[{id:'wamid.canonical'}]}));
 const q=queue();await dispatchReceiptWhatsApp(q.sb);assert.ok(q.patches.some((p:any)=>p.registered_phone==='5511900000000'));assert.equal(q.patches.at(-1).recipient_phone,'551100000000');assert.equal(q.patches.at(-1).status,'accepted');
});

test('inbox persists receipt buttons without invoking the commercial robot',async()=>{
 const {storeMetaInboundMessages}=await import('../api/lib/adminWhatsAppInbox');
 for(const raw of [{type:'button',button:{payload:`acrec:view:${id}`,text:'Ver comprovante'}},{type:'interactive',interactive:{button_reply:{id:`acrec:approve:${id}`,title:'Dar baixa'}}}]){
  const tables:string[]=[],saved:any[]=[];const sb:any={from(table:string){tables.push(table);if(!['admin_whatsapp_messages','admin_whatsapp_conversations'].includes(table))throw Error('Commercial handler was invoked');const q:any={select(){return q},eq(){return q},update(){return q},insert(value:any){saved.push(value);return q},maybeSingle:async()=>({data:table==='admin_whatsapp_conversations'?{id:'conversation',unread_count:0}:null}),then(resolve:any){resolve({error:null})}};return q;}};
  const body={object:'whatsapp_business_account',entry:[{changes:[{value:{messages:[{...raw,from:'5511920033501',id:'wamid.test.'+randomUUID(),timestamp:'1794772800'}]}}]}]};
  assert.equal(await storeMetaInboundMessages(sb,body),1);assert.equal(saved.length,1);assert.equal(saved[0].direction,'inbound');assert.equal(tables.includes('growth_prospects'),false);
 }
});

test('complete Meta webhook stores a receipt click and routes it exclusively to the payment RPC',async()=>{
 const {processMetaCloudWebhook}=await import('../api/lib/whatsappMetaWebhook');const calls:string[]=[],tables:string[]=[];
 const sb:any={rpc:async(name:string)=>{calls.push(name);return{data:{status:'file',replayed:true}}},from(table:string){tables.push(table);if(!['admin_whatsapp_messages','admin_whatsapp_conversations'].includes(table))throw Error('Commercial side effect');const q:any={select(){return q},eq(){return q},update(){return q},insert(){return q},maybeSingle:async()=>({data:table==='admin_whatsapp_conversations'?{id:'conversation',unread_count:0}:null}),then(resolve:any){resolve({error:null})}};return q;}};
 const result=await processMetaCloudWebhook(sb,{object:'whatsapp_business_account',entry:[{changes:[{value:{messages:[{type:'button',from:'5511920033501',id:'wamid.route.'+randomUUID(),timestamp:'1794772800',button:{payload:`acrec:view:${id}`,text:'Ver comprovante'}}]}}]}]});
 assert.equal(result.inbound,1);assert.deepEqual(calls,['receipt_whatsapp_action']);assert.equal(tables.includes('growth_prospects'),false);
});

test('each new receipt interaction renews its controls; webhook replay does not renew them',async()=>{
 let replay=false,paid=false;const controls:any[]=[];const sb:any={rpc:async()=>({data:{status:'file',replayed:replay,id:'receipt',tenant_id:'owner',nome:'Marcos',competencia:'2026-11-10',storage_path:'private.pdf',mime_type:'application/pdf',can_approve:!paid}})};
 const deps:any={sendFile:async()=>'',sendText:async()=>({}),sendControls:async(...args:any[])=>{controls.push(args[2]);return'wamid.controls'}};
 await handleReceiptWhatsAppInbound(sb,inbound('view'),deps);assert.equal(controls.length,1);assert.equal(controls[0].canApprove,true);
 replay=true;await handleReceiptWhatsAppInbound(sb,inbound('view'),deps);assert.equal(controls.length,1);
 replay=false;paid=true;await handleReceiptWhatsAppInbound(sb,{...inbound('view'),externalId:'wamid.next-view'},deps);assert.equal(controls.length,2);assert.equal(controls[1].canApprove,false);assert.equal(controls[1].inboundId,'wamid.next-view');
});

test('renewed WhatsApp controls carry exact receipt binding and hide settlement after payment',async t=>{
 metaEnv(t);const {sendReceiptWhatsAppControls}=await import('../api/lib/receiptWhatsAppControls');const {configureWhatsAppDeliveryTracking}=await import('../api/lib/whatsappDeliveryTracking');const inserts:any[]=[],requests:any[]=[];
 const sb:any={from(table:string){const q:any={insert(value:any){if(table==='whatsapp_deliveries')inserts.push(value);return q},select(){return q},single:async()=>({data:{id:'delivery',status:'sending',external_id:null}}),update(){return q},eq(){return q},then(resolve:any){resolve({error:null})}};return q;}};configureWhatsAppDeliveryTracking(sb);t.after(()=>configureWhatsAppDeliveryTracking(null as any));
 t.mock.method(globalThis,'fetch',async(_url:any,init:any)=>{requests.push(JSON.parse(init.body));return Response.json({messages:[{id:'wamid.fresh'}]});});
 const input={ticket:id,receipt:'receipt',tenant:'owner',inboundId:'wamid.trigger',name:'Marcos',competencia:'11/2026',canApprove:true};await sendReceiptWhatsAppControls(sb,'5511900000000',input);
 assert.equal(inserts[0].source,'receipt_review_controls');assert.equal(inserts[0].source_id,'receipt');assert.equal(inserts[0].metadata.ticketId,id);assert.equal(requests[0].type,'interactive');assert.deepEqual(requests[0].interactive.action.buttons.map((b:any)=>b.reply.id),[`acrec:view:${id}`,`acrec:approve:${id}`]);
 await sendReceiptWhatsAppControls(sb,'5511900000000',{...input,inboundId:'wamid.trigger2',canApprove:false});assert.equal(requests[1].interactive.action.buttons.length,1);assert.equal(requests[1].interactive.action.buttons[0].reply.title,'Ver comprovante');
});
