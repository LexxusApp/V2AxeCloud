import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
export const careScaffold=`create role anon;create role authenticated;create role service_role;
create schema auth;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table perfil_lider(id uuid primary key,tenant_id uuid,nome_terreiro text,is_blocked boolean default false,deleted_at timestamptz);
create table filhos_de_santo(id uuid primary key,user_id uuid,tenant_id uuid,lider_id uuid,status text,nome text,email text);
create table piloto_coadministradores(id uuid default gen_random_uuid(),tenant_id uuid,filho_id uuid,user_id uuid,ativo boolean,permissoes jsonb,cargo_delegado text,updated_at timestamptz,unique(tenant_id,filho_id));
create table piloto_coadministradores_auditoria(tenant_id uuid,filho_id uuid,actor_user_id uuid,before_state jsonb,after_state jsonb);
create table almoxarifado(id uuid primary key default gen_random_uuid(),tenant_id uuid,lider_id uuid,item text,categoria text,quantidade_atual integer,quantidade_minima integer);
create table piloto_estoque_itens(item_id uuid primary key references almoxarifado(id) on delete cascade,tenant_id uuid,unidade text default 'un.',escala int default 1,arquivado boolean default false);
create table piloto_estoque_movimentos(id uuid primary key,tenant_id uuid,item_ref uuid,nome text,unidade text,tipo text,antes bigint,depois bigint,motivo text,created_at timestamptz default now());
create table financeiro(id uuid primary key default gen_random_uuid(),tenant_id uuid,lider_id uuid,tipo text,valor numeric,categoria text,data date,descricao text,status text,lancamento_manual boolean,data_pagamento date);
create table gestao_registros(id uuid primary key,tenant_id uuid,tipo text,titulo text,descricao text,status text,data_inicio timestamptz,data_fim timestamptz,metadata jsonb,created_at timestamptz default now());`;

export async function createCareDatabase(){const db=new PGlite();await db.exec(careScaffold);await db.exec(readFileSync(new URL('../../supabase/migrations/20261129160000_care_pilot.sql',import.meta.url),'utf8'));await db.exec(readFileSync(new URL('../../supabase/migrations/20261130231500_care_person_first.sql',import.meta.url),'utf8'));return db;}

