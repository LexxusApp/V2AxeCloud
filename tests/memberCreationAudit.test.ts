import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';

test('eventos de membros: cadastro direto, recuperação idempotente, isolamento e atomicidade',async()=>{
 const db=new PGlite(),tenant=randomUUID(),other=randomUUID(),member=randomUUID(),old=randomUUID();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create schema auth;create function auth.uid() returns uuid language sql as 'select null::uuid';
   create table perfil_lider(id uuid primary key,nome_terreiro text);
   create table filhos_de_santo(id uuid primary key,tenant_id uuid,lider_id uuid,nome text,created_at timestamptz default now());
   create table member_registration_verifications(member_id uuid primary key,channel text);
   create table access_logs(id uuid primary key default gen_random_uuid(),created_at timestamptz not null,event_type text not null,user_id uuid,target_type text,target_id text,description text,tenant_id uuid,metadata jsonb);`);
  await db.query('insert into perfil_lider values($1,$2),($3,$4)',[tenant,'Casa principal',other,'Outra casa']);
  await db.query("insert into filhos_de_santo values($1,$2,$2,'Histórico','2026-12-07T10:00:00Z')",[old,tenant]);
  const migration=readFileSync('supabase/migrations/20261208010000_member_creation_audit.sql','utf8');
  await db.exec(migration);await db.exec(migration);
  await db.query("insert into filhos_de_santo(id,tenant_id,lider_id,nome) values($1,$2,$2,'Novo membro')",[member,other]);
  const audit=(await db.query<any>('select * from access_logs')).rows[0];
  assert.equal(audit.target_id,member);assert.equal(audit.tenant_id,other);assert.equal(audit.metadata.source,'member_registry');
  assert.equal(audit.metadata.verificationChannel,null);assert.match(audit.description,/Outra casa/);
  await db.query('select record_member_creation_audit($1,true)',[old]);
  await db.query('select record_member_creation_audit($1,true)',[old]);
  const recovered=(await db.query<any>('select * from access_logs where target_id=$1',[old])).rows[0];
  assert.equal(recovered.created_at.toISOString(),'2026-12-07T10:00:00.000Z');assert.equal(recovered.metadata.reconstructed,true);assert.equal(recovered.user_id,null);
  assert.match(recovered.description,/histórico recuperado/);assert.equal((await db.query('select * from access_logs')).rows.length,2);
  const permissions=(await db.query<any>(`select has_function_privilege('anon','public.record_member_creation_audit(uuid,boolean)','execute') anon,has_function_privilege('authenticated','public.record_member_creation_audit(uuid,boolean)','execute') authenticated,has_function_privilege('service_role','public.record_member_creation_audit(uuid,boolean)','execute') service`)).rows[0];
  assert.deepEqual(permissions,{anon:false,authenticated:false,service:true});
  await db.exec("alter table access_logs add constraint reject_new_events check(event_type<>'filho.created') not valid");
  const rejected=randomUUID();
  await assert.rejects(()=>db.query("insert into filhos_de_santo(id,tenant_id,lider_id,nome) values($1,$2,$2,'Falha')",[rejected,tenant]));
  assert.equal((await db.query('select * from filhos_de_santo where id=$1',[rejected])).rows.length,0);
 }finally{await db.close();}
});
