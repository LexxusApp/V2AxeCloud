import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {memberPasswordRecoveryService} from '../api/lib/memberPasswordRecoveryRoutes';
import {verifyMemberPassword} from '../api/lib/memberAccessPassword';
import {resolveFilhoCredentials} from '../api/lib/filhoLoginRoute';

async function fixture(){
 const db=new PGlite(),member=randomUUID(),house=randomUUID();
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table perfil_lider(id uuid primary key,is_blocked boolean default false,deleted_at timestamptz);
 create table filhos_de_santo(id uuid primary key,user_id uuid,nome text,email text,cpf text,whatsapp_phone text,telefone text,status text,tenant_id uuid,lider_id uuid,data_entrada date);
 create table member_access_passwords(filho_id uuid primary key,password_hash text,legacy_login_disabled boolean,updated_at timestamptz);
 create function member_registration_phone_identity(p_phone text) returns text language sql immutable as
 $$select case when length(regexp_replace(coalesce(p_phone,''),'[^0-9]','','g')) in (10,11) then '55'||regexp_replace(p_phone,'[^0-9]','','g') else regexp_replace(coalesce(p_phone,''),'[^0-9]','','g') end$$;`);
 await db.exec(readFileSync('supabase/migrations/20261212010000_member_password_recovery.sql','utf8'));
 await db.query('insert into perfil_lider(id) values($1)',[house]);
 await db.query(`insert into filhos_de_santo(id,user_id,nome,email,cpf,whatsapp_phone,status,tenant_id,lider_id)
 values($1,$2,'Membro Teste','member@example.invalid','12345678901','+5511999999999','Ativo',$3,$3)`,[member,randomUUID(),house]);
 let down=false;
 const sent:Array<{phone:string;code:string;channel:string}>=[];
 const sb:any={
  rpc:async(name:string,args:any)=>{try{
   if(name==='find_members_for_password_login')return {data:(await db.query('select * from filhos_de_santo')).rows,error:null};
   const keys=Object.keys(args);const r=await db.query<any>(`select ${name}(${keys.map((k,i)=>`${k}=>$${i+1}`).join(',')}) result`,Object.values(args));
   return {data:r.rows[0].result,error:null};
  }catch(error){return {error};}},
  from:(table:string)=>{
   const filters:Array<[string,any]>=[];let mutation:any=null,ids:string[]|null=null;
   const q:any={select:()=>q,in:(_k:string,v:string[])=>{ids=v;return q;},eq:(k:string,v:any)=>{filters.push([k,v]);return q;},update:(v:any)=>{mutation=v;return q;},
    maybeSingle:async()=>({data:(await db.query(`select * from ${table} where ${filters.map(([k],i)=>`${k}=$${i+1}`).join(' and ')}`,filters.map(([,v])=>v))).rows[0]||null,error:null}),
    then:(resolve:any,reject:any)=>{if(!mutation)return db.query(`select * from ${table} where filho_id=any($1::uuid[])`,[ids]).then(r=>resolve({data:r.rows,error:null}),reject);
     const keys=Object.keys(mutation);return db.query(`update ${table} set ${keys.map((k,i)=>`${k}=$${i+1}`).join(',')} where ${filters.map(([k],i)=>`${k}=$${keys.length+i+1}`).join(' and ')}`,[...Object.values(mutation),...filters.map(([,v])=>v)]).then(()=>resolve({error:null}),reject);},
   };return q;
  },
 };
 const service=memberPasswordRecoveryService(sb,async(phone,code,channel)=>{if(down)throw Error('provider down');sent.push({phone,code,channel});},'test-recovery-secret-with-more-than-32-chars');
 const password='UmaSenhaNova@2026',body=(challengeId:string,code=sent.at(-1)!.code)=>({challengeId,code,newPassword:password,confirmPassword:password});
 return {db,member,house,sb,service,sent,password,body,down:(value:boolean)=>{down=value;}};
}
test('membro recupera por WhatsApp, muda só sua senha e entra com a senha nova; código não pode ser reutilizado',async()=>{
 const f=await fixture();try{
  const issued=await f.service.request('(11) 99999-9999','whatsapp','ip');
  assert.equal(f.sent[0].phone,'5511999999999');assert.equal(f.sent[0].channel,'whatsapp');
  const challenge=(await f.db.query<any>('select * from member_password_recovery')).rows[0];
  assert.notEqual(challenge.code_hash,f.sent[0].code);
  await assert.rejects(()=>f.service.complete(f.body(issued.challengeId,'999999'===f.sent[0].code?'111111':'999999')));
  assert.equal((await f.db.query('select * from member_access_passwords')).rows.length,0);
  const success=await f.service.complete({...f.body(issued.challengeId),memberId:randomUUID(),tenantId:randomUUID()});
  assert.equal(success.memberId,f.member);assert.equal(success.tenantId,f.house);
  const saved=(await f.db.query<any>('select * from member_access_passwords')).rows[0];
  assert.equal(saved.legacy_login_disabled,true);assert.ok(await verifyMemberPassword(f.password,saved.password_hash));
  assert.equal((await resolveFilhoCredentials(f.sb,'11999999999',f.password)).child?.id,f.member);
  await assert.rejects(()=>f.service.complete(f.body(issued.challengeId)));
 }finally{await f.db.close();}
});
test('falha do WhatsApp invalida código e permite alternativa SMS; envio e tentativas têm limites',async()=>{
 const f=await fixture();try{
  f.down(true);await assert.rejects(()=>f.service.request('11999999999','whatsapp','ip'),/Não foi possível enviar/);
  f.down(false);const issued=await f.service.request('11999999999','sms','ip');assert.equal(f.sent[0].channel,'sms');
  await assert.rejects(()=>f.service.request('11999999999','sms','ip'),(e:any)=>e.statusCode===429);
  const wrong=f.sent[0].code==='000000'?'111111':'000000';
  for(let n=0;n<5;n++)await assert.rejects(()=>f.service.complete(f.body(issued.challengeId,wrong)));
  await assert.rejects(()=>f.service.complete(f.body(issued.challengeId)));
  assert.equal((await f.db.query('select * from member_access_passwords')).rows.length,0);
 }finally{await f.db.close();}
});
test('número ambíguo ou inexistente não escolhe outra casa; códigos expirados e vínculo alterado são recusados',async()=>{
 const f=await fixture();try{
  await f.service.request('21999999999','whatsapp','ip');assert.equal(f.sent.length,0);
  const issued=await f.service.request('11999999999','sms','ip');
  await f.db.query('update filhos_de_santo set whatsapp_phone=$1 where id=$2',['+5521999999999',f.member]);
  await assert.rejects(()=>f.service.complete(f.body(issued.challengeId)));
  await f.db.query('update filhos_de_santo set whatsapp_phone=$1 where id=$2',['+5511999999999',f.member]);
  await f.db.exec(`update member_password_recovery set expires_at=now()-interval '1 second'`);
  await assert.rejects(()=>f.service.complete(f.body(issued.challengeId)));
  await f.db.query(`insert into filhos_de_santo(id,nome,whatsapp_phone,status,tenant_id,lider_id) values($1,'Outro','+5511999999999','Ativo',$2,$2)`,[randomUUID(),f.house]);
  await f.service.request('11999999999','whatsapp','ip');assert.equal(f.sent.length,1);
 }finally{await f.db.close();}
});
test('casa bloqueada e membro inativo não recebem código; senhas fracas e confirmação diferente são recusadas',async()=>{
 const f=await fixture();try{
  await f.db.query('update perfil_lider set is_blocked=true where id=$1',[f.house]);
  await f.service.request('11999999999','whatsapp','ip');assert.equal(f.sent.length,0);
  await f.db.query('update perfil_lider set is_blocked=false where id=$1',[f.house]);
  const issued=await f.service.request('11999999999','sms','ip');
  await assert.rejects(()=>f.service.complete({...f.body(issued.challengeId),newPassword:'123456'}));
  await assert.rejects(()=>f.service.complete({...f.body(issued.challengeId),confirmPassword:'OutraSenha@2026'}));
  await f.db.exec(`update filhos_de_santo set status='Inativo'`);
  await assert.rejects(()=>f.service.complete(f.body(issued.challengeId)));
 }finally{await f.db.close();}
});
test('consulta truncada não escolhe uma casa arbitrária entre números parecidos',async()=>{
 const f=await fixture();try{
  const own=(await f.db.query('select * from filhos_de_santo')).rows[0],original=f.sb.rpc;
  f.sb.rpc=async(name:string,args:any)=>name==='find_members_for_password_login'?{data:[own,...Array.from({length:20},()=>({...own,id:randomUUID(),whatsapp_phone:'+5521999999999'}))],error:null}:original(name,args);
  await f.service.request('11999999999','whatsapp','ip');assert.equal(f.sent.length,0);
 }finally{await f.db.close();}
});
test('confirmações concorrentes consomem o código uma única vez',async()=>{
 const f=await fixture();try{
  const issued=await f.service.request('11999999999','sms','ip');
  const result=await Promise.allSettled([f.service.complete(f.body(issued.challengeId)),f.service.complete(f.body(issued.challengeId))]);
  assert.equal(result.filter(r=>r.status==='fulfilled').length,1);assert.equal(result.filter(r=>r.status==='rejected').length,1);
  assert.equal((await f.db.query('select * from member_access_passwords')).rows.length,1);
 }finally{await f.db.close();}
});
