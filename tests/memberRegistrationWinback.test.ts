import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {extractMetaInboundMessages} from '../api/lib/adminWhatsAppInbox';
import {activateMemberRegistrationWinback,winbackPhoneIdentity,MEMBER_REGISTRATION_WINBACK_BUTTON as title,MEMBER_REGISTRATION_WINBACK_PAYLOAD as payload} from '../api/lib/memberRegistrationWinback';

const phone='5511984591717',legacyPhone='551184591717';
function click(from=phone,interactive=false){return extractMetaInboundMessages({object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{messages:[{from,id:'wamid.test-'+randomUUID(),timestamp:String(Math.floor(Date.now()/1000)),type:interactive?'interactive':'button',...(interactive?{interactive:{type:'button_reply',button_reply:{id:payload,title}}}:{button:{text:title,payload}})}]}}]}]})[0];}
async function fixture(){
 const db=new PGlite(),tenant=randomUUID(),other=randomUUID(),calls:any[]=[],replies:any[]=[];
 await db.exec(`create role anon;create role authenticated;create role service_role;
  create table perfil_lider(id uuid primary key,tenant_id uuid,nome_terreiro text,whatsapp text,is_admin_global boolean default false,deleted_at timestamptz,is_blocked boolean,access_block_reason text,access_blocked_at timestamptz,updated_at timestamptz);
  create table subscriptions(id uuid primary key,status text,plan text,expires_at timestamptz,updated_at timestamptz);
  create table filhos_de_santo(id uuid primary key,tenant_id uuid,nome text);
  create table access_logs(id uuid primary key default gen_random_uuid(),event_type text,target_type text,target_id text,tenant_id uuid,description text,metadata jsonb);`);
 await db.query("insert into perfil_lider(id,tenant_id,nome_terreiro,whatsapp,is_blocked,access_block_reason) values($1,$1,'Casa teste',$2,true,'subscription_expired'),($3,$3,'Outra casa','5521988887777',true,'subscription_expired')",[tenant,legacyPhone,other]);
 await db.query("insert into subscriptions values($1,'active','premium',now()-interval '20 days',now()),($2,'active','premium',now()-interval '20 days',now())",[tenant,other]);
 await db.query("insert into filhos_de_santo values($1,$2,'Membro preservado')",[randomUUID(),tenant]);
 const migration=readFileSync('supabase/migrations/20261209200000_member_registration_winback_trial.sql','utf8');await db.exec(migration);await db.exec(migration);
 let failReply=false;
 const sb:any={from:(table:string)=>{assert.equal(table,'perfil_lider');const q:any={select:()=>q,is:()=>q,order:()=>q,range:async(from:number,to:number)=>{const rows=(await db.query<any>('select * from perfil_lider where deleted_at is null order by id')).rows;return{data:rows.slice(from,to+1),error:null};}};return q;},
 rpc:async(name:string,args:any)=>{assert.equal(name,'member_registration_winback_activate');calls.push(args);try{return{data:(await db.query<any>('select member_registration_winback_activate($1,$2,$3) value',[args.p_tenant_id,args.p_phone,args.p_message_id])).rows[0].value,error:null};}catch(error){return{error};}}};
 const send=async(to:string,text:string,tenantId:string)=>{replies.push({to,text,tenantId});if(failReply)throw Error('fixture transport failure');};
 return{db,tenant,other,sb,calls,replies,send,failReply:()=>{failReply=true;}};
}
test('new campaign: real Meta button shape activates exactly 15 days, preserves members and grants only once',async()=>{
 const f=await fixture();try{
  assert.equal(winbackPhoneIdentity(legacyPhone),phone);assert.equal(winbackPhoneIdentity('+55 (11) 98459-1717'),phone);
  const first=await activateMemberRegistrationWinback(f.sb,click(),f.send);assert.equal(first.applied,true);assert.equal(first.confirmationSent,true);
  const grant=(await f.db.query<any>('select * from member_registration_winback_grants')).rows[0];assert.equal(grant.tenant_id,f.tenant);assert.equal(grant.expires_at-grant.activated_at,15*24*60*60*1000);
  const house=(await f.db.query<any>('select is_blocked,access_block_reason from perfil_lider where id=$1',[f.tenant])).rows[0];assert.deepEqual(house,{is_blocked:false,access_block_reason:null});
  assert.equal((await f.db.query<any>('select status from subscriptions where id=$1',[f.tenant])).rows[0].status,'active');
  assert.equal((await f.db.query('select * from filhos_de_santo')).rows.length,1);assert.equal(f.replies.length,1);assert.equal(f.replies[0].tenantId,f.tenant);assert.match(f.replies[0].text,/Convidar médiuns/);
  const again=await activateMemberRegistrationWinback(f.sb,click(phone,true),f.send);assert.equal(again.applied,false);assert.equal(again.reason,'already_granted');
  const replay=(await f.db.query<any>('select expires_at from member_registration_winback_grants')).rows[0];assert.equal(replay.expires_at.toISOString(),grant.expires_at.toISOString());assert.equal(f.replies.length,1);
  assert.equal((await f.db.query('select * from access_logs')).rows.length,1);
  assert.equal((await f.db.query<any>('select is_blocked from perfil_lider where id=$1',[f.other])).rows[0].is_blocked,true);
 }finally{await f.db.close();}
});
test('new campaign: same suffix in another DDD, ambiguous owner, text and altered payload do not activate',async()=>{
 const f=await fixture();try{
  for(const message of [click('5521984591717'),{...click(),messageType:'text'},{...click(),raw:{button:{payload:'forged',text:title}}}])assert.equal((await activateMemberRegistrationWinback(f.sb,message,f.send)).applied,false);
  assert.equal(f.calls.length,0);assert.equal(f.replies.length,0);
  await f.db.query('update perfil_lider set whatsapp=$1 where id=$2',[phone,f.other]);
  assert.equal((await activateMemberRegistrationWinback(f.sb,click(),f.send)).applied,false);assert.equal(f.calls.length,0);
 }finally{await f.db.close();}
});
test('new campaign: concurrent clicks serialize, notification failure never repeats or reverses a grant',async()=>{
 const f=await fixture();try{
  f.failReply();const results=await Promise.all([activateMemberRegistrationWinback(f.sb,click(),f.send),activateMemberRegistrationWinback(f.sb,click(phone,true),f.send)]);
  assert.equal(results.filter(r=>r.applied).length,1);assert.equal(results.find(r=>r.applied)?.confirmationSent,false);assert.equal(f.replies.length,1);
  assert.equal((await f.db.query('select * from member_registration_winback_grants')).rows.length,1);
 }finally{await f.db.close();}
});
test('new campaign: paid access is not shortened; manual blocks and partial database failures cannot grant a trial',async()=>{
 const f=await fixture();try{
  await f.db.query("update subscriptions set expires_at=now()+interval '40 days' where id=$1",[f.tenant]);
  const before=(await f.db.query<any>('select expires_at from subscriptions where id=$1',[f.tenant])).rows[0].expires_at;
  const active=await activateMemberRegistrationWinback(f.sb,click(),f.send);assert.equal(active.applied,false);assert.equal(active.reason,'already_active');
  assert.equal((await f.db.query<any>('select expires_at from subscriptions where id=$1',[f.tenant])).rows[0].expires_at.toISOString(),before.toISOString());
  await f.db.query("update subscriptions set expires_at=now()-interval '20 days' where id=$1",[f.tenant]);
  await f.db.query("update perfil_lider set access_block_reason='manual_hold' where id=$1",[f.tenant]);await assert.rejects(()=>activateMemberRegistrationWinback(f.sb,click(),f.send));
  await f.db.query("update perfil_lider set access_block_reason='subscription_expired' where id=$1",[f.tenant]);
  await f.db.exec('alter table perfil_lider add constraint reject_unlock check(is_blocked=true) not valid');
  await assert.rejects(()=>activateMemberRegistrationWinback(f.sb,click(),f.send));
  assert.equal((await f.db.query<any>('select expires_at<now() expired from subscriptions where id=$1',[f.tenant])).rows[0].expired,true);
  assert.equal((await f.db.query('select * from member_registration_winback_grants')).rows.length,0);assert.equal(f.replies.length,0);
  const permissions=(await f.db.query<any>(`select has_function_privilege('anon','public.member_registration_winback_activate(uuid,text,text)','execute') anon,has_function_privilege('authenticated','public.member_registration_winback_activate(uuid,text,text)','execute') authenticated,has_function_privilege('service_role','public.member_registration_winback_activate(uuid,text,text)','execute') service,has_table_privilege('authenticated','public.member_registration_winback_grants','select') ledger`)).rows[0];
  assert.deepEqual(permissions,{anon:false,authenticated:false,service:true,ledger:false});
 }finally{await f.db.close();}
});
