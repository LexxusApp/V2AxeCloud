import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {completeMemberAccessLink,registerMemberAccessLinkRoutes} from '../api/lib/memberAccessLinkRoutes';
import {hashMemberPassword,verifyMemberPassword} from '../api/lib/memberAccessPassword';

const token='a'.repeat(64),password='MinhaNovaSenha@2026';
function fixture(){
 const actor=randomUUID(),member=randomUUID(),tenant=randomUUID();let consumed=false,verifications=0,discarded=0,dbError=false;
 const calls:any[]=[];
 const sb:any={rpc:async(name:string,args:any)=>{calls.push({name,args});return dbError?{error:{message:'private provider information'}}:{data:{memberId:member,tenantId:tenant,name:'Membro'}};}};
 const verify:any=async(value:string)=>{verifications++;assert.equal(value,token);if(consumed)throw Object.assign(Error('Link expirado ou utilizado.'),{statusCode:401});consumed=true;return{user:{id:actor,email:'f_member@axecloud.internal',user_metadata:{role:'filho'}},session:{access_token:'test-access',refresh_token:'test-refresh',expires_in:3600},discard:async()=>{discarded++;}};};
 const body={token,newPassword:password,confirmPassword:password};
 return{actor,member,tenant,sb,verify,body,calls,get verifications(){return verifications;},get discarded(){return discarded;},failDatabase:()=>{dbError=true;}};
}
test('link: validation does not consume token; verified identity alone chooses the password target',async()=>{
 const f=fixture();
 for(const body of [{...f.body,token:'invalid'},{...f.body,newPassword:'weak'},{...f.body,confirmPassword:'OutraSenha@2026'}])await assert.rejects(()=>completeMemberAccessLink(f.sb,body,f.verify));
 assert.equal(f.verifications,0);assert.equal(f.calls.length,0);
 const result=await completeMemberAccessLink(f.sb,{...f.body,userId:randomUUID(),filhoId:randomUUID(),tenantId:randomUUID()},f.verify);
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].name,'member_access_link_set_password');
 assert.equal(f.calls[0].args.p_user_id,f.actor);assert.equal(await verifyMemberPassword(password,f.calls[0].args.p_password_hash),true);
 assert.deepEqual(Object.keys(f.calls[0].args).sort(),['p_password_hash','p_user_id']);
 assert.equal(result.userId,f.actor);assert.equal(result.member.memberId,f.member);assert.equal(result.session.access_token,'test-access');
 assert.equal(JSON.stringify(result).includes(password),false);assert.equal(f.discarded,0);
 await assert.rejects(()=>completeMemberAccessLink(f.sb,f.body,f.verify),(e:any)=>e.statusCode===401);
 assert.equal(f.calls.length,1);
});
test('link: database failure returns no session, discards the temporary grant and exposes no provider error',async()=>{
 const f=fixture();f.failDatabase();
 await assert.rejects(()=>completeMemberAccessLink(f.sb,f.body,f.verify),(e:any)=>e.statusCode===409&&!e.message.includes('private'));
 assert.equal(f.discarded,1);
});
test('link: an OTP for an owner cannot reset a member password',async()=>{
 const f=fixture();let discarded=false;
 const verify:any=async()=>({user:{id:f.actor,email:'owner@example.invalid',user_metadata:{role:'zelador'}},session:{access_token:'test-access',refresh_token:'test-refresh'},discard:async()=>{discarded=true;}});
 await assert.rejects(()=>completeMemberAccessLink(f.sb,f.body,verify),(e:any)=>e.statusCode===409);
 assert.equal(f.calls.length,0);assert.equal(discarded,true);
});
test('link endpoint: errors are not cached and never return provider details or session tokens',async()=>{
 let handler:any;
 const app:any={post:(_path:string,...callbacks:any[])=>{handler=callbacks.at(-1);}};
 registerMemberAccessLinkRoutes(app,{} as any,async()=>{throw Error('private provider information');});
 const headers:any={},res:any={statusCode:200,setHeader:(k:string,v:string)=>{headers[k]=v;},status:(n:number)=>{res.statusCode=n;return res;},json:(body:any)=>{res.body=body;}};
 await handler({body:{token,newPassword:password,confirmPassword:password}},res);
 assert.equal(res.statusCode,500);assert.equal(headers['Cache-Control'],'private, no-store');assert.deepEqual(Object.keys(res.body),['error']);assert.doesNotMatch(JSON.stringify(res.body),/private provider|test-access|MinhaNova/);
});

test('link SQL: atomic password update, legacy revoked, isolation, inactive/blocked/deleted/shared/owner denied, server-only',async()=>{
 const db=new PGlite(),tenant=randomUUID(),actor=randomUUID(),member=randomUUID(),other=randomUUID(),otherActor=randomUUID();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create table perfil_lider(id uuid primary key,nome_terreiro text,is_admin_global boolean default false,is_blocked boolean default false,deleted_at timestamptz);
   create table filhos_de_santo(id uuid primary key,user_id uuid,nome text,status text,tenant_id uuid,lider_id uuid);
   create table member_access_passwords(filho_id uuid primary key references filhos_de_santo(id),password_hash text,legacy_login_disabled boolean default false,updated_at timestamptz);`);
  await db.query("insert into perfil_lider(id,nome_terreiro) values($1,'Casa')",[tenant]);
  await db.query("insert into filhos_de_santo values($1,$2,'Membro','Ativo',$3,$3),($4,$5,'Outro','Ativo',$3,$3)",[member,actor,tenant,other,otherActor]);
  const oldHash=await hashMemberPassword('SenhaAnterior@2026'),newHash=await hashMemberPassword(password);
  await db.query('insert into member_access_passwords values($1,$2,false,now()),($3,$2,false,now())',[member,oldHash,other]);
  const migration=readFileSync('supabase/migrations/20261208020000_member_access_link_password.sql','utf8');await db.exec(migration);await db.exec(migration);
  const update=()=>db.query<any>('select member_access_link_set_password($1,$2) result',[actor,newHash]);
  assert.equal((await update()).rows[0].result.memberId,member);
  const saved=(await db.query<any>('select * from member_access_passwords where filho_id=$1',[member])).rows[0];
  assert.equal(saved.legacy_login_disabled,true);assert.equal(await verifyMemberPassword(password,saved.password_hash),true);assert.equal(await verifyMemberPassword('SenhaAnterior@2026',saved.password_hash),false);
  assert.equal((await db.query<any>('select password_hash from member_access_passwords where filho_id=$1',[other])).rows[0].password_hash,oldHash);
  await assert.rejects(()=>db.query('select member_access_link_set_password($1,$2)',[actor,'plaintext']));
  await assert.rejects(()=>db.query('select member_access_link_set_password($1,$2)',[randomUUID(),newHash]));
  for(const status of ['Inativo','Desligado','Falecido','Cancelado']){await db.query('update filhos_de_santo set status=$1 where id=$2',[status,member]);await assert.rejects(update);}
  await db.query("update filhos_de_santo set status='Ativo' where id=$1",[member]);
  await db.query('update perfil_lider set is_blocked=true where id=$1',[tenant]);await assert.rejects(update);
  await db.query('update perfil_lider set is_blocked=false,deleted_at=now() where id=$1',[tenant]);await assert.rejects(update);
  await db.query('update perfil_lider set deleted_at=null where id=$1',[tenant]);
  await db.query('update filhos_de_santo set user_id=$1 where id=$2',[actor,other]);await assert.rejects(update);
  await db.query('update filhos_de_santo set user_id=$1 where id=$2',[otherActor,other]);
  await db.query("insert into perfil_lider(id,nome_terreiro) values($1,'Outra casa')",[actor]);await assert.rejects(update);
  await db.query("update perfil_lider set nome_terreiro='Meu Terreiro',is_admin_global=true where id=$1",[actor]);await assert.rejects(update);
  await db.query('delete from perfil_lider where id=$1',[actor]);
  const permissions=(await db.query<any>(`select has_function_privilege('anon','public.member_access_link_set_password(uuid,text)','execute') anon,has_function_privilege('authenticated','public.member_access_link_set_password(uuid,text)','execute') authenticated,has_function_privilege('service_role','public.member_access_link_set_password(uuid,text)','execute') service`)).rows[0];
  assert.deepEqual(permissions,{anon:false,authenticated:false,service:true});
  await db.exec("alter table member_access_passwords add constraint reject_update check(legacy_login_disabled=false) not valid");await assert.rejects(update);
  assert.equal((await db.query<any>('select password_hash from member_access_passwords where filho_id=$1',[member])).rows[0].password_hash,newHash);
 }finally{await db.close();}
});
