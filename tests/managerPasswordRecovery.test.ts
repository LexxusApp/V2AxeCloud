import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {registerForgotPasswordWhatsappRoutes} from '../api/lib/forgotPasswordWhatsappRoutes';
import {resolveForgotPasswordTemplateName,buildForgotPasswordOtpComponents} from '../api/lib/whatsappMetaCloud';
process.env.WA_META_APP_SECRET='fixture-secret-for-password-reset-tests';
function fixture(metadata=true){
 const manager={id:randomUUID(),email:'manager@example.invalid',user_metadata:metadata?{whatsapp:'11999999999'}:{}},rows:any[]=[],sent:string[]=[],writes:any[]=[];
 const sb:any={auth:{admin:{listUsers:async()=>({data:{users:[manager]},error:null}),getUserById:async()=>({data:{user:manager},error:null}),updateUserById:async(id:string,value:any)=>{writes.push({id,...value});return {error:null};}}},from:(table:string)=>{
  let source=table==='password_reset_whatsapp_otp'?rows:table==='perfil_lider'?[{id:manager.id,whatsapp:'11999999999'}]:[],filters:Array<[string,any]>=[],remove=false,mutation:any=null;
  const result=()=>{let matches=source.filter(r=>filters.every(([k,v])=>r[k]===v));if(remove)matches.forEach(r=>source.splice(source.indexOf(r),1));if(mutation)matches.forEach(r=>Object.assign(r,mutation));return {data:matches[0]||null,error:null};};
  const q:any={select:()=>q,eq:(k:string,v:any)=>{filters.push([k,v]);return q;},delete:()=>{remove=true;return q;},update:(v:any)=>{mutation=v;return q;},upsert:async(value:any)=>{rows.splice(0,rows.length,value);return {error:null};},insert:async()=>({error:null}),maybeSingle:async()=>result(),then:(resolve:any)=>resolve(result())};return q;
 }};
 const handlers:any={};registerForgotPasswordWhatsappRoutes({post:(name:string,...h:any[])=>{handlers[name]=h.at(-1);}} as any,{supabaseAdmin:sb,sendOtp:async(_phone,_email,code)=>{sent.push(code);return {channel:'template'};}});
 async function call(action:string,body:any){const res:any={statusCode:200,status(code:number){this.statusCode=code;return this;},json(value:any){this.body=value;return this;}};await handlers['/api/v1/auth/forgot-password/'+action]({body,headers:{}} as any,res);return res;}
 const request={loginEmail:manager.email,whatsapp:'11999999999'},confirm=()=>({...request,code:sent.at(-1),newPassword:'ForteUnica@2026',confirmPassword:'ForteUnica@2026'});
 return {manager,rows,sent,writes,request,confirm,call};
}
test('gestão recupera com celular dos metadados ou perfil; só altera o usuário verificado, código não repete',async(t)=>{
 t.mock.method(globalThis,'fetch',async()=>new Response(''));
 for(const metadata of [true,false]){
  const f=fixture(metadata);assert.equal((await f.call('request',f.request)).statusCode,200);assert.equal(f.sent.length,1);
  assert.equal((await f.call('confirm',{...f.confirm(),code:f.sent[0]==='000000'?'111111':'000000'})).statusCode,400);assert.equal(f.writes.length,0);
  assert.equal((await f.call('confirm',f.confirm())).statusCode,200);assert.equal(f.writes.length,1);assert.equal(f.writes[0].id,f.manager.id);assert.equal(f.writes[0].password,'ForteUnica@2026');
  assert.equal((await f.call('confirm',f.confirm())).statusCode,400);assert.equal(f.writes.length,1);
 }
});
test('gestão: e-mail/celular divergentes, expiração e limite de tentativas não permitem redefinir',async(t)=>{
 t.mock.method(globalThis,'fetch',async()=>new Response(''));
 const f=fixture();await f.call('request',{...f.request,whatsapp:'21999999999'});assert.equal(f.sent.length,0);
 await f.call('request',f.request);f.rows[0].expires_at=new Date(0).toISOString();assert.equal((await f.call('confirm',f.confirm())).statusCode,400);
 await f.call('request',f.request);f.rows[0].attempts=5;assert.equal((await f.call('confirm',f.confirm())).statusCode,429);assert.equal(f.writes.length,0);
});
test('o nome padrão corresponde ao template de autenticação aprovado com botão de copiar código',()=>{
 const a=process.env.WA_META_TEMPLATE_FORGOT_PASSWORD,b=process.env.WA_META_TEMPLATE_RECUPERAR_SENHA;delete process.env.WA_META_TEMPLATE_FORGOT_PASSWORD;delete process.env.WA_META_TEMPLATE_RECUPERAR_SENHA;
 try{assert.equal(resolveForgotPasswordTemplateName(),'recuperar_senha_axecloud');assert.equal(buildForgotPasswordOtpComponents('','123456').length,2);}
 finally{if(a!==undefined)process.env.WA_META_TEMPLATE_FORGOT_PASSWORD=a;if(b!==undefined)process.env.WA_META_TEMPLATE_RECUPERAR_SENHA=b;}
});
