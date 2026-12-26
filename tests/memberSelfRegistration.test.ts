import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomBytes,randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {memberRegistrationService,registerMemberSelfRegistrationRoutes,sendMemberRegistrationOtp} from '../api/lib/memberSelfRegistrationRoutes';
import {MEMBER_REGISTRATION_PILOT as tenant,memberSelfRegistrationEnabled} from '../lib/memberSelfRegistration';
import {verifyMemberPassword} from '../api/lib/memberAccessPassword';
import {tenantDispatchEnabled} from '../api/lib/tenantDispatchPolicy';

async function fixture() {
  const db=new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema auth;create function auth.uid() returns uuid language sql as 'select null::uuid';
    create table perfil_lider(id uuid primary key,tenant_id uuid,nome_terreiro text,is_blocked boolean default false,deleted_at timestamptz);
    create table filhos_de_santo(id uuid primary key default gen_random_uuid(),tenant_id uuid,lider_id uuid not null,nome text not null,whatsapp_phone text,telefone text,status text,cargo text,orixa_frente text,data_entrada date,user_id uuid,cpf text,email text,created_at timestamptz not null default now());
    create table access_logs(id uuid primary key default gen_random_uuid(),created_at timestamptz not null default now(),event_type text not null,user_id uuid,target_type text,target_id text,description text,tenant_id uuid,metadata jsonb);
    create table member_access_passwords(filho_id uuid primary key references filhos_de_santo(id),password_hash text,legacy_login_disabled boolean default false);
    create table notificacoes(id uuid primary key,tenant_id uuid not null,tipo text not null,mensagem text not null,lida boolean default false,created_at timestamptz default now());
  `);
  await db.exec(readFileSync('supabase/migrations/20261205200000_member_self_registration.sql','utf8'));
  await db.exec(readFileSync('supabase/migrations/20261207150000_member_registration_general_rollout.sql','utf8'));
  await db.exec(readFileSync('supabase/migrations/20261207220000_member_registration_sms.sql','utf8'));
  await db.exec(readFileSync('supabase/migrations/20261208010000_member_creation_audit.sql','utf8'));
  await db.query('insert into perfil_lider(id,tenant_id,nome_terreiro) values($1,$1,$2)',[tenant,'Terreiro Base']);
  const token=randomBytes(32).toString('base64url'),link=randomUUID();
  await db.query('insert into member_registration_links(id,tenant_id,token) values($1,$2,$3)',[link,tenant,token]);
  const sb:any={
    rpc:async(name:string,args:Record<string,unknown>)=>{try{const keys=Object.keys(args);const result=await db.query<any>(`select public.${name}(${keys.map((k,i)=>`${k}=>$${i+1}`).join(',')}) result`,Object.values(args));return{data:result.rows[0].result,error:null};}catch(error){return{error};}},
    from:(table:string)=>{
      const filters:Array<[string,unknown]>=[];let values:Record<string,unknown>|null=null;
      const query:any={
        select:()=>query,update:(v:Record<string,unknown>)=>{values=v;return query;},eq:(k:string,v:unknown)=>{filters.push([k,v]);return query;},
        upsert:async(values:any)=>{await db.query('insert into member_registration_links(tenant_id,token) values($1,$2) on conflict(tenant_id) do nothing',[values.tenant_id,values.token]);return{error:null};},
        maybeSingle:async()=>{const result=await db.query<any>(`select * from ${table} where ${filters.map(([k],i)=>`${k}=$${i+1}`).join(' and ')}`,filters.map(([,v])=>v));return{data:result.rows[0]||null,error:null};},
        then:(resolve:any,reject:any)=>{const keys=Object.keys(values!);return db.query(`update ${table} set ${keys.map((k,i)=>`${k}=$${i+1}`).join(',')} where ${filters.map(([k],i)=>`${k}=$${keys.length+i+1}`).join(' and ')}`,[...Object.values(values!),...filters.map(([,v])=>v)]).then(()=>resolve({error:null}),reject);},
      };query.single=query.maybeSingle;return query;
    },
  };
  const messages:Array<{phone:string;code:string;tenantId:string;channel?:string}>=[];let down=false;
  const sender=async(phone:string,code:string,tenantId:string,channel?:string)=>{if(down)throw Error('provider down');messages.push({phone,code,tenantId,channel});};
  const service=memberRegistrationService(sb,sender,'a-test-key-with-at-least-32-characters');
  const password='TesteForte@2026';
  const body=(id:string,code=messages.at(-1)!.code)=>({challengeId:id,code,name:'  Maria   Silva  ',password,confirmPassword:password,tenantId:randomUUID(),role:'admin'});
  return {db,sb,service,sender,token,link,messages,password,body,setDown:(value:boolean)=>{down=value;}};
}

test('autocadastro: vínculo fixado no servidor, senha própria, OTP de uso único e sem privilégios de gestão',async()=>{
  const f=await fixture();try{
    assert.equal((await f.service.invitation(f.token)).name,'Terreiro Base');
    const issued=await f.service.issue(f.token,'+55 (11) 99999-9999','127.0.0.1');
    assert.equal(f.messages[0].phone,'5511999999999');assert.equal(f.messages[0].tenantId,tenant);
    const challenge=(await f.db.query<any>('select * from member_registration_challenges')).rows[0];
    assert.notEqual(challenge.code_hash,f.messages[0].code);assert.equal(challenge.member_id,null);
    const wrong=f.messages[0].code==='000000'?'111111':'000000';
    await assert.rejects(()=>f.service.complete(f.token,f.body(issued.challengeId,wrong)),(e:any)=>e.code==='invalid_code');
    assert.equal((await f.db.query('select * from filhos_de_santo')).rows.length,0);
    const result=await f.service.complete(f.token,f.body(issued.challengeId));
    const member=(await f.db.query<any>('select * from filhos_de_santo')).rows[0];
    assert.equal(member.id,result.memberId);assert.equal(member.tenant_id,tenant);assert.equal(member.lider_id,tenant);
    assert.equal(member.nome,'Maria Silva');assert.equal(member.status,'Ativo');assert.equal(member.user_id,null);assert.equal(member.cargo,'');assert.equal(member.orixa_frente,'');assert.equal(member.email,null);assert.equal(member.cpf,null);
    const credential=(await f.db.query<any>('select * from member_access_passwords')).rows[0];
    assert.equal(credential.legacy_login_disabled,true);assert.equal(await verifyMemberPassword(f.password,credential.password_hash),true);
    const receipt=(await f.db.query<any>('select member_id,phone from member_registration_verifications')).rows[0];
    assert.deepEqual(receipt,{member_id:member.id,phone:'5511999999999'});
    const notice=(await f.db.query<any>('select * from notificacoes')).rows[0];
    assert.equal(notice.id,member.id);assert.equal(notice.tenant_id,tenant);assert.equal(notice.tipo,'membro_autocadastro');assert.equal(notice.lida,false);assert.match(notice.mensagem,/Maria Silva/);
    const audit=(await f.db.query<any>('select * from access_logs')).rows[0];
    assert.equal(audit.target_id,member.id);assert.equal(audit.event_type,'filho.created');assert.equal(audit.tenant_id,tenant);
    assert.equal(audit.metadata.source,'self_registration');assert.equal(audit.metadata.verificationChannel,'whatsapp');
    assert.equal(audit.metadata.reconstructed,false);assert.match(audit.description,/pelo link/);
    await assert.rejects(()=>f.service.complete(f.token,f.body(issued.challengeId)));
    assert.equal((await f.db.query('select * from filhos_de_santo')).rows.length,1);
    assert.equal((await f.db.query('select * from notificacoes')).rows.length,1);
    assert.equal((await f.db.query('select * from access_logs')).rows.length,1);
    assert.equal(f.messages.length,1);
    const permissions=(await f.db.query<any>(`select has_table_privilege('anon','public.member_registration_links','select') links,has_table_privilege('authenticated','public.member_registration_challenges','select') challenges,has_function_privilege('authenticated','public.member_registration_complete(text,uuid,text,text,text)','execute') complete`)).rows[0];
    assert.deepEqual(permissions,{links:false,challenges:false,complete:false});
  }finally{await f.db.close();}
});

test('autocadastro: isolamento entre casas, código trocado, reenvio, expiração e limite de tentativas',async()=>{
  const f=await fixture();try{
    await assert.rejects(()=>f.service.issue('x'.repeat(43),'11999999999','127.0.0.1'));
    assert.equal(f.messages.length,0);
    const other=randomUUID(),otherToken='o'.repeat(43);
    await f.db.query('insert into perfil_lider(id,tenant_id) values($1,$1)',[other]);
    await f.db.query('insert into member_registration_links(tenant_id,token) values($1,$2)',[other,otherToken]);
    await f.service.issue(otherToken,'91999999999','127.0.0.1');
    assert.equal(f.messages.at(-1)!.tenantId,other);
    const issued=await f.service.issue(f.token,'11999999999','127.0.0.1');
    await assert.rejects(()=>f.service.issue(f.token,'11999999999','127.0.0.2'),(e:any)=>e.statusCode===429);
    await assert.rejects(()=>f.service.complete(otherToken,f.body(issued.challengeId)));
    const correct=f.messages.at(-1)!.code,wrong=correct==='000000'?'111111':'000000';
    for(let i=0;i<5;i++)await assert.rejects(()=>f.service.complete(f.token,f.body(issued.challengeId,wrong)));
    await assert.rejects(()=>f.service.complete(f.token,f.body(issued.challengeId,correct)));
    const expired=await f.service.issue(f.token,'21999999999','127.0.0.1');
    await f.db.query("update member_registration_challenges set expires_at=now()-interval '1 second' where id=$1",[expired.challengeId]);
    await assert.rejects(()=>f.service.complete(f.token,f.body(expired.challengeId)));
    const old=await f.service.issue(f.token,'31999999999','127.0.0.1'),oldBody=f.body(old.challengeId);
    await f.db.query("update member_registration_challenges set created_at=now()-interval '61 seconds' where id=$1",[old.challengeId]);
    await f.service.issue(f.token,'31999999999','127.0.0.1');
    await assert.rejects(()=>f.service.complete(f.token,oldBody));
    await f.db.query('update member_registration_links set enabled=false where token=$1',[f.token]);
    await assert.rejects(()=>f.service.complete(f.token,f.body(old.challengeId)));
    assert.equal((await f.db.query('select * from filhos_de_santo')).rows.length,0);
  }finally{await f.db.close();}
});

test('autocadastro: envio com falha não confirma telefone; duplicidade e concorrência preservam fichas existentes',async()=>{
  const f=await fixture();try{
    f.setDown(true);await assert.rejects(()=>f.service.issue(f.token,'11999999999','127.0.0.1'));
    const failed=(await f.db.query<any>('select sent_at,expires_at<now() expired from member_registration_challenges')).rows[0];
    assert.deepEqual(failed,{sent_at:null,expired:true});f.setDown(false);
    const issued=await f.service.issue(f.token,'21999999999','127.0.0.1');
    const body=f.body(issued.challengeId);
    const results=await Promise.allSettled([f.service.complete(f.token,body),f.service.complete(f.token,body)]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    const existing=randomUUID();await f.db.query('insert into filhos_de_santo(id,lider_id,tenant_id,nome,whatsapp_phone,status) values($1,$2,$2,$3,$4,$5)',[existing,tenant,'Ficha existente','(31) 99999-9999','Inativo']);
    const duplicate=await f.service.issue(f.token,'+55 31 99999-9999','127.0.0.1');
    await assert.rejects(()=>f.service.complete(f.token,f.body(duplicate.challengeId)),(e:any)=>e.code==='already_registered');
    assert.equal((await f.db.query<any>('select nome,status from filhos_de_santo where id=$1',[existing])).rows[0].status,'Inativo');
    assert.equal((await f.db.query('select * from member_access_passwords where filho_id=$1',[existing])).rows.length,0);
    // Two distinct codes for the same phone must still create at most one member.
    const first=await f.service.issue(f.token,'41999999999','127.0.0.2'),firstBody=f.body(first.challengeId);
    await f.db.query("update member_registration_challenges set created_at=now()-interval '61 seconds' where id=$1",[first.challengeId]);
    const second=await f.service.issue(f.token,'41999999999','127.0.0.2'),secondBody=f.body(second.challengeId);
    const concurrent=await Promise.allSettled([f.service.complete(f.token,firstBody),f.service.complete(f.token,secondBody)]);
    assert.equal(concurrent.filter(r=>r.status==='fulfilled').length,1);
  }finally{await f.db.close();}
});

test('autocadastro: limite persistente por IP e número; rollout geral e autenticação preservada',async()=>{
  const f=await fixture();try{
    for(let i=0;i<5;i++){await f.service.issue(f.token,'51999999999','127.0.0.2');await f.db.query("update member_registration_challenges set created_at=now()-interval '61 seconds' where phone='5551999999999'");}
    await assert.rejects(()=>f.service.issue(f.token,'51999999999','127.0.0.3'),(e:any)=>e.statusCode===429&&e.retryAfter===3600);
    for(let i=0;i<100;i++)await f.service.issue(f.token,String(61990000000+i),'127.0.0.4');
    await assert.rejects(()=>f.service.issue(f.token,'71999999999','127.0.0.4'),(e:any)=>e.statusCode===429);
    assert.equal(memberSelfRegistrationEnabled(tenant),true);assert.equal(memberSelfRegistrationEnabled(randomUUID()),true);assert.equal(memberSelfRegistrationEnabled('invalido'),false);
    assert.equal(memberSelfRegistrationEnabled(tenant),true);

    assert.equal(await tenantDispatchEnabled({} as any,tenant,'member_registration_otp'),true);


  }finally{await f.db.close();}
});

test('autocadastro: APIs públicas não revelam convites e somente titulares podem obter o link',async()=>{
  const f=await fixture();
  const previous=process.env.MEMBER_REGISTRATION_OTP_SECRET;
  process.env.MEMBER_REGISTRATION_OTP_SECRET='a-test-key-with-at-least-32-characters';
  try{
    let actor=tenant;
    f.sb.auth={getUser:async()=>({data:{user:{id:actor,email:'owner@example.test'}},error:null})};
    const handlers:Record<string,any>={};
    registerMemberSelfRegistrationRoutes({get:(path:string,...items:any[])=>{handlers['GET '+path]=items.at(-1);},post:(path:string,...items:any[])=>{handlers['POST '+path]=items.at(-1);}} as any,f.sb,f.sender);
    const call=async(route:string,body:any={},signed=true,token=f.token)=>{
      const res:any={statusCode:200,set(){return this;},setHeader(){return this;},status(code:number){this.statusCode=code;return this;},json(value:any){this.body=value;return this;}};
      await handlers[route]({params:{token},body,headers:signed?{authorization:'Bearer fixture'}:{}},res);return res;
    };
    const meta=await call('GET /api/v1/members/self-registration/:token',{},false);
    assert.equal(meta.body.houseName,'Terreiro Base');assert.equal(meta.body.channels.whatsapp,true);assert.equal(typeof meta.body.channels.sms,'boolean');
    assert.equal((await call('POST /api/v1/members/self-registration/link',{},false)).statusCode,401);
    actor=randomUUID();assert.equal((await call('POST /api/v1/members/self-registration/link')).statusCode,403);
    await f.db.query('insert into perfil_lider(id,tenant_id,nome_terreiro) values($1,$1,$2)',[actor,'Outra casa']);
    const ownerLink=await call('POST /api/v1/members/self-registration/link',{tenantId:tenant});
    assert.equal(ownerLink.statusCode,200);
    const ownToken=new URL(ownerLink.body.url).searchParams.get('cadastro-membro');
    assert.equal((await f.service.invitation(ownToken)).tenant_id,actor);
    await f.db.query('update perfil_lider set is_blocked=true where id=$1',[actor]);
    assert.equal((await call('POST /api/v1/members/self-registration/link')).statusCode,403);
    await assert.rejects(()=>f.service.issue(ownToken!,'11999999999','127.0.0.1'));
    assert.equal((await call('GET /api/v1/members/self-registration/:token',{},false,'x'.repeat(43))).statusCode,404);
    assert.equal((await call('POST /api/v1/members/self-registration/:token/request',{phone:'errado'},false)).statusCode,400);
    assert.equal(f.messages.length,0);
  }finally{if(previous===undefined)delete process.env.MEMBER_REGISTRATION_OTP_SECRET;else process.env.MEMBER_REGISTRATION_OTP_SECRET=previous;await f.db.close();}
});

test('autocadastro geral: cada casa recebe somente o aviso do próprio cadastro, e falha no aviso reverte a criação',async()=>{
  const f=await fixture();try{
    const other=randomUUID(),token=randomBytes(32).toString('base64url');
    await f.db.query('insert into perfil_lider(id,tenant_id,nome_terreiro) values($1,$1,$2)',[other,'Segunda casa']);
    await f.db.query('insert into member_registration_links(tenant_id,token) values($1,$2)',[other,token]);
    const first=await f.service.issue(f.token,'11999999999','127.0.0.1');
    const one=await f.service.complete(f.token,f.body(first.challengeId));
    const second=await f.service.issue(token,'21999999999','127.0.0.1');
    const two=await f.service.complete(token,{...f.body(second.challengeId),name:'João da outra casa',tenantId:tenant});
    const notices=(await f.db.query<any>('select id,tenant_id,mensagem,lida from notificacoes order by mensagem')).rows;
    assert.equal(notices.length,2);
    assert.equal(notices.find(n=>n.id===one.memberId).tenant_id,tenant);
    assert.equal(notices.find(n=>n.id===two.memberId).tenant_id,other);
    assert.match(notices.find(n=>n.id===two.memberId).mensagem,/João da outra casa/);
    assert.equal(notices.every(n=>n.lida===false),true);
    await f.db.exec("create function fail_notice() returns trigger language plpgsql as $$begin raise exception 'notice unavailable';end$$;create trigger fail_notice before insert on notificacoes for each row execute function fail_notice();");
    const third=await f.service.issue(f.token,'31999999999','127.0.0.1');
    await assert.rejects(()=>f.service.complete(f.token,f.body(third.challengeId)),(e:any)=>e.statusCode===503);
    assert.equal((await f.db.query('select * from filhos_de_santo')).rows.length,2);
    assert.equal((await f.db.query('select * from member_access_passwords')).rows.length,2);
    const challenge=(await f.db.query<any>('select consumed_at,member_id from member_registration_challenges where id=$1',[third.challengeId])).rows[0];
    assert.deepEqual(challenge,{consumed_at:null,member_id:null});
  }finally{await f.db.close();}
});

test('SMS: cadastro fora do piloto grava o canal real, mantém vínculo e gera aviso no sino',async()=>{
  const f=await fixture();try{
    const other=randomUUID(),token=randomBytes(32).toString('base64url');
    await f.db.query('insert into perfil_lider(id,tenant_id,nome_terreiro) values($1,$1,$2)',[other,'Casa fora do piloto']);
    await f.db.query('insert into member_registration_links(tenant_id,token) values($1,$2)',[other,token]);
    const challenge=await f.service.issue(token,'+55 11 99999-9999','127.0.0.1','sms');
    assert.equal(challenge.channel,'sms');assert.equal(f.messages.at(-1)!.channel,'sms');
    const body={...f.body(challenge.challengeId),channel:'whatsapp',tenantId:tenant};
    const result=await f.service.complete(token,body);
    assert.equal(result.tenantId,other);
    const receipt=(await f.db.query<any>('select phone,channel from member_registration_verifications where member_id=$1',[result.memberId])).rows[0];
    assert.deepEqual(receipt,{phone:'5511999999999',channel:'sms'});
    const notice=(await f.db.query<any>('select tenant_id,lida from notificacoes where id=$1',[result.memberId])).rows[0];
    assert.deepEqual(notice,{tenant_id:other,lida:false});
    const audit=(await f.db.query<any>('select tenant_id,metadata from access_logs where target_id=$1',[result.memberId])).rows[0];
    assert.equal(audit.tenant_id,other);assert.equal(audit.metadata.source,'self_registration');assert.equal(audit.metadata.verificationChannel,'sms');
    const row=(await f.db.query<any>('select channel,consumed_at from member_registration_challenges where id=$1',[challenge.challengeId])).rows[0];
    assert.equal(row.channel,'sms');assert.ok(row.consumed_at);
    await assert.rejects(()=>f.service.complete(token,body));
    assert.equal((await f.db.query('select * from notificacoes')).rows.length,1);
    const whatsapp=await f.service.issue(token,'+55 21 99999-9999','127.0.0.1');
    const waResult=await f.service.complete(token,f.body(whatsapp.challengeId));
    assert.equal((await f.db.query<any>('select channel from member_registration_verifications where member_id=$1',[waResult.memberId])).rows[0].channel,'whatsapp');
  }finally{await f.db.close();}
});

test('SMS: troca de canal compartilha limites e invalida o código anterior; falha de envio não confirma o celular',async()=>{
  const f=await fixture();try{
    await assert.rejects(()=>f.service.issue(f.token,'+34 612 345 678','127.0.0.1','sms'),(e:any)=>e.statusCode===400);
    await assert.rejects(()=>f.service.issue(f.token,'1133334444','127.0.0.1','sms'),(e:any)=>e.statusCode===400);
    await assert.rejects(()=>f.service.issue(f.token,'11999999999','127.0.0.1','email' as any),(e:any)=>e.statusCode===400);
    assert.equal(f.messages.length,0);
    const old=await f.service.issue(f.token,'11999999999','127.0.0.1');const oldBody=f.body(old.challengeId);
    await assert.rejects(()=>f.service.issue(f.token,'11999999999','127.0.0.2','sms'),(e:any)=>e.statusCode===429);
    await f.db.query("update member_registration_challenges set created_at=now()-interval '61 seconds' where id=$1",[old.challengeId]);
    const sms=await f.service.issue(f.token,'11999999999','127.0.0.1','sms');const smsBody=f.body(sms.challengeId);
    await assert.rejects(()=>f.service.complete(f.token,oldBody));
    await f.service.complete(f.token,smsBody);
    f.setDown(true);await assert.rejects(()=>f.service.issue(f.token,'21999999999','127.0.0.1','sms'));
    const failed=(await f.db.query<any>("select sent_at,channel,expires_at<now() expired from member_registration_challenges where phone='5521999999999'")).rows[0];
    assert.deepEqual(failed,{sent_at:null,channel:'sms',expired:true});
    assert.equal((await f.db.query('select * from member_registration_verifications')).rows.length,1);
  }finally{await f.db.close();}
});

test('SMS: envio usa o serviço Comtele com conteúdo de autenticação e trata recusas sem vazar o código',async t=>{
  const previous=process.env.COMTELE_API_KEY;process.env.COMTELE_API_KEY='test-only-sms-key';
  t.after(()=>{if(previous===undefined)delete process.env.COMTELE_API_KEY;else process.env.COMTELE_API_KEY=previous;});
  const calls:any[]=[];let fail=false;
  t.mock.method(globalThis,'fetch',async(url:any,init:any)=>{calls.push({url,body:JSON.parse(init.body)});return Response.json(fail?{hasError:true,message:'provider rejected'}:{hasError:false,object:{requestId:'sms-fixture',status:'queued'}});});
  assert.deepEqual(await sendMemberRegistrationOtp('5511999999999','123456',tenant,'sms'),{requestId:'sms-fixture'});
  assert.equal(calls[0].url,'https://api.comtele.com.br/messages/sms/batch/send');
  assert.equal(calls[0].body.messages[0].receiver,'5511999999999');
  assert.match(calls[0].body.messages[0].message,/123456/);assert.equal(calls[0].body.messages[0].tag,'member_registration_otp');
  fail=true;await assert.rejects(()=>sendMemberRegistrationOtp('5511999999999','654321',tenant,'sms'),(e:any)=>e.statusCode===503&&!e.message.includes('654321'));
  await assert.rejects(()=>sendMemberRegistrationOtp('34612345678','123456',tenant,'sms'));
  assert.equal(calls.length,2);
});
