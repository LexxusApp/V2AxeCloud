import test from 'node:test';
import assert from 'node:assert/strict';
import {isEligibleSmsTipo,normalizeSmsPhone,triggerSmsFallbackForFailedDelivery} from '../api/lib/comteleSms';

const tenant='10000000-0000-4000-8000-000000000001',child='20000000-0000-4000-8000-000000000002';
function fixture(change:Record<string,unknown>={}){
 const member={id:child,tenant_id:tenant,lider_id:tenant,user_id:'30000000-0000-4000-8000-000000000003',nome:'Membro',email:'member@example.invalid',data_entrada:'2026-11-01',whatsapp_phone:'11999998888',...change};
 const state={ownerPhone:'11888887777',ownerMetadataPhone:'',databaseError:false};
 const writes:any[]=[];
 const sb:any={auth:{admin:{getUserById:async()=>({data:{user:{user_metadata:{whatsapp:state.ownerMetadataPhone}}},error:null})}},from(table:string){
  const q:any={select(){return q},eq(){return q},or(){return q},insert(v:any){writes.push(v);return q},update(){return q},maybeSingle:async()=>({data:table==='filhos_de_santo'?member:table==='perfil_lider'?{id:tenant,nome_terreiro:'Casa',whatsapp:state.ownerPhone}:table==='whatsapp_config'?{metadata:{preferences:{}}}:null,error:state.databaseError?{message:'offline'}:null}),then(resolve:any){return Promise.resolve({error:null}).then(resolve)}};return q;
 }};return{sb,state,writes};
}
const opts={tenantId:tenant,filhoId:child,phone:'5511999998888',tipo:'mensalidade_pendente',mensagemOriginal:'Mensalidade de dezembro R$ 80,00'};

test('announcements containing cadastro/mensalidade never qualify for SMS',()=>{
 for(const tipo of ['dica_do_dia_comprovante_mensalidade_axecloud_v1','atualizacao_cadastro_sem_cpf_axecloud_v2','admin_mensalidade','cobranca_assinatura','dados_acesso_zelador','resumo_disparo_gira','axecloud_comprovante_mensalidade_zelador_v1'])assert.equal(isEligibleSmsTipo(tipo),false,tipo);
 for(const tipo of ['aviso_gira','dados_acesso','mensalidade_pendente','mural_aviso'])assert.equal(isEligibleSmsTipo(tipo),true,tipo);
});
test('RS DDD 55 stays part of a national mobile number',()=>{assert.equal(normalizeSmsPhone('55999998888'),'5555999998888');assert.equal(normalizeSmsPhone('+55 55 99999-8888'),'5555999998888');});
test('automatic SMS without a member or house never contacts DB or provider',async t=>{
 const sb:any={from(){throw Error('Unexpected database request')}};let calls=0;
 t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Unexpected external request')});
 for(const input of [{...opts,filhoId:null},{...opts,tenantId:null},{...opts,filhoId:null,tipo:'dica_do_dia_comprovante_mensalidade_axecloud_v1'}])assert.equal((await triggerSmsFallbackForFailedDelivery(sb,input)).sent,false);
 assert.equal(calls,0);
});
test('member of another house, changed phone, or owner identity cannot receive fallback',async t=>{
 const previous=process.env.COMTELE_API_KEY;process.env.COMTELE_API_KEY='unit';t.after(()=>{if(previous===undefined)delete process.env.COMTELE_API_KEY;else process.env.COMTELE_API_KEY=previous});let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Unexpected SMS')});
 for(const change of [{tenant_id:child,lider_id:child},{whatsapp_phone:'11911112222'},{user_id:tenant}]){const f=fixture(change);assert.equal((await triggerSmsFallbackForFailedDelivery(f.sb,opts)).sent,false);}
 const f=fixture();f.state.ownerPhone=opts.phone;assert.equal((await triggerSmsFallbackForFailedDelivery(f.sb,opts)).sent,false);
 f.state.ownerPhone='11888887777';f.state.ownerMetadataPhone=opts.phone;assert.equal((await triggerSmsFallbackForFailedDelivery(f.sb,opts)).sent,false);assert.equal(calls,0);
});
test('database lookup failure cannot fall through to SMS',async t=>{
 const f=fixture();f.state.databaseError=true;let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Unexpected SMS')});
 try{const result=await triggerSmsFallbackForFailedDelivery(f.sb,opts);assert.equal(result.sent,false);}catch(error){assert.match(String(error),/indispon|conferir|offline/i);}assert.equal(calls,0);
});
test('legitimate member fallback still reaches mocked provider once',async t=>{
 const previous=process.env.COMTELE_API_KEY;process.env.COMTELE_API_KEY='unit';t.after(()=>{if(previous===undefined)delete process.env.COMTELE_API_KEY;else process.env.COMTELE_API_KEY=previous});
 const f=fixture();let calls=0;
 t.mock.method(globalThis,'fetch',async(_url:any,init:any)=>{calls++;assert.match(String(init.body),/5511999998888/);return Response.json({hasError:false,object:{requestId:'test-sms-request',status:'sent'}})});
 const result=await triggerSmsFallbackForFailedDelivery(f.sb,opts);assert.equal(result.sent,true);assert.equal(calls,1);assert.equal(f.writes[0].filho_id,child);
});
