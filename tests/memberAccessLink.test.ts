import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemberAccessLink } from '../api/lib/memberAccessLink';
import { buildContaAtivaComponents, buildWhatsAppAuditMessage } from '../api/lib/whatsappMetaCloud';

function setup(options: {unbound?:boolean; shared?:boolean; leader?:boolean; role?:string; banned?:boolean; badIdentity?:boolean; race?:boolean; create?:boolean} = {}) {
  const child:any = {id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', user_id:options.unbound ? null : 'member-auth', nome:'Membro',status:'Ativo'};
  const user = {id:'member-auth',email:`f_${child.id}@axecloud.internal`,user_metadata:{role:options.role||'filho'},banned_until:options.banned?'2099-01-01':null};
  const writes:any[]=[]; let generated=0, created=0;
  const sb:any = { auth: { admin: {
    getUserById: async()=>({data:{user}}),
    listUsers: async()=>({data:{users:options.create?[]:[user]}}),
    createUser: async(input:any)=>{created++;writes.push({create:input});return {data:{user}};},
    updateUserById: async()=>{throw Error('Existing password must never change');},
    generateLink: async(input:any)=>{generated++;assert.deepEqual(input,{type:'magiclink',email:user.email});return {data:{user:options.badIdentity?{id:'other'}:user,properties:{hashed_token:'a'.repeat(64)}}};},
  } }, from(table:string) {
    let update:any;
    const q:any={select:()=>q,eq:()=>q,is:()=>q,update:(value:any)=>{update=value;writes.push({table,value});return q;},
      maybeSingle:async()=>({data:options.leader?{nome_terreiro:'Outra casa'}:null,error:null}),
      then:(resolve:any)=>resolve({data:table==='filhos_de_santo' ? update ? (options.race?[]:[{id:child.id}]) : options.shared?[{id:'foreign-child'}]:child.user_id?[{id:child.id}]:[] : [],error:null})};return q;
  }};
  return {sb,child,writes,get generated(){return generated;},get created(){return created;}};
}

test('resend creates a one-use link for the same bound auth identity without password writes',async()=>{
 const f=setup();const link=await createMemberAccessLink(f.sb,f.child);
 const url=new URL(link);assert.equal(url.origin,'https://axecloud.com.br');assert.equal(url.pathname,'/entrar');
 assert.equal(url.searchParams.get('modo'),'filho');assert.equal(url.hash,'#member-access='+'a'.repeat(64));
 assert.deepEqual(f.writes,[]);assert.equal(f.generated,1);
});
test('unbound member is provisioned once, bound before generating link, never emailed',async()=>{
 const f=setup({unbound:true,create:true});await createMemberAccessLink(f.sb,f.child);
 assert.equal(f.created,1);assert.equal(f.writes[0].create.email_confirm,true);
 assert.equal(f.writes[0].create.user_metadata.role,'filho');
 assert.deepEqual(f.writes[1],{table:'filhos_de_santo',value:{user_id:'member-auth'}});assert.equal(f.generated,1);
});
test('existing unbound shadow identity is reused without resetting its password',async()=>{
 const f=setup({unbound:true});await createMemberAccessLink(f.sb,f.child);assert.equal(f.created,0);assert.equal(f.writes.length,1);
});
test('leader identities, shared identities, banned and inactive members cannot receive a member link',async()=>{
 for(const options of [{leader:true},{shared:true},{role:'zelador'},{role:'admin'},{banned:true}]){
  const f=setup(options);await assert.rejects(createMemberAccessLink(f.sb,f.child));assert.equal(f.generated,0);
 }
 const f=setup();f.child.status='Inativo';await assert.rejects(createMemberAccessLink(f.sb,f.child));assert.equal(f.generated,0);
});
test('concurrent identity binding fails closed before creating an auth token',async()=>{
 const f=setup({unbound:true,race:true});await assert.rejects(createMemberAccessLink(f.sb,f.child));assert.equal(f.generated,0);
});
test('Auth cannot substitute another account in the generated link',async()=>{
 const f=setup({badIdentity:true});await assert.rejects(createMemberAccessLink(f.sb,f.child));
});
test('approved credential template includes the full link and history excludes its secret',()=>{
 const link='https://axecloud.com.br/entrar?modo=filho#member-access='+'a'.repeat(64);
 const vars={member_access_link:link,login_url:link,filho_login_id:'AXC-2026-AAAA',senha_acesso:''};
 for(const template of ['acesso_membro_guia_axecloud','conta_membro_cadastro_axecloud','conta_membro_portal_axecloud']){
  const components=buildContaAtivaComponents('Membro','Casa',vars,template);
  assert.ok(JSON.stringify(components).includes(link));assert.match(JSON.stringify(components),/defina sua nova senha/);
 }
 const audit=buildWhatsAppAuditMessage('dados_acesso',vars,'Membro','Casa');
 assert.doesNotMatch(audit, /member-access=|a{64}/);assert.match(audit,/Link seguro enviado/);
});
