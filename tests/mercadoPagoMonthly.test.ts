import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes} from 'node:crypto';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {mpConfig,mpEncrypt,mpDecrypt,verifyMpSignature} from '../api/lib/mercadoPagoClient.ts';
import {assertMpPayment} from '../api/lib/mercadoPagoMonthlyService.ts';
import {mpPayerInput} from '../api/lib/mercadoPagoMonthlyRoutes.ts';
import {MERCADO_PAGO_PILOT_TENANT as tenant,isMercadoPagoPilot} from '../lib/mercadoPagoMonthly.ts';
import {isPilotPersonalMemberOperation} from '../lib/memberOperationScope.js';

test('isolamento do piloto e permissões pessoais não liberam conexão de terceiros',()=>{
  assert.equal(isMercadoPagoPilot(tenant),true);assert.equal(isMercadoPagoPilot('outra-casa'),false);
  assert.equal(isPilotPersonalMemberOperation('/api/v1/mercadopago/monthly/pay','POST'),true);
  assert.equal(isPilotPersonalMemberOperation('/api/v1/mercadopago/oauth/start','POST'),false);
});
test('credenciais são autenticadas pela criptografia e vinculadas ao terreiro',()=>{
  process.env.MP_TOKEN_ENCRYPTION_KEY=randomBytes(32).toString('base64');
  const encrypted=mpEncrypt({access_token:'secret'},tenant);
  assert.equal(mpDecrypt(encrypted,tenant).access_token,'secret');
  assert.throws(()=>mpDecrypt(encrypted,'outra-casa'));
  assert.throws(()=>mpDecrypt(encrypted.slice(0,-6)+'AAAAAA',tenant));
  assert.equal(mpConfig().ready,false);
});
test('assinatura verifica id da URL, request id, segredo e timestamp',()=>{
  const id='12345',requestId='request',secret='test-secret',ts=String(Math.floor(Date.now()/1000));
  const digest=createHmac('sha256',secret).update(`id:${id};request-id:${requestId};ts:${ts};`).digest('hex');
  const signature=`ts=${ts},v1=${digest}`;
  assert.equal(verifyMpSignature(id,requestId,signature,secret),true);
  assert.equal(verifyMpSignature('999',requestId,signature,secret),false);
  assert.equal(verifyMpSignature(id,'forged',signature,secret),false);
  assert.equal(verifyMpSignature(id,requestId,signature,''),false);
});
test('confirmação rejeita pagamento de outro recebedor, valor, moeda ou referência',()=>{
  const attempt={id:'attempt',collector_id:'123',amount_cents:1000};
  const bank={id:999,collector_id:123,currency_id:'BRL',external_reference:'axe-monthly:attempt',transaction_amount:10};
  assert.doesNotThrow(()=>assertMpPayment(bank,attempt));
  for(const changes of [{collector_id:456},{currency_id:'USD'},{transaction_amount:9},{external_reference:'other'}])assert.throws(()=>assertMpPayment({...bank,...changes},attempt));
  assert.throws(()=>assertMpPayment({...bank,payment_type_id:'ticket'},{...attempt,method:'card'}));
  assert.doesNotThrow(()=>assertMpPayment({...bank,payment_type_id:'credit_card'},{...attempt,method:'card'}));
  assert.throws(()=>mpPayerInput({payer:{email:'f_test@axecloud.internal'}},'pix'));
  assert.throws(()=>mpPayerInput({payer:{email:'user@example.com',identification:{type:'CPF',number:'123'}}},'pix'));
});

test('reserva e baixa são atômicas; duplicidade, divergência e estorno preservam o financeiro',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create table public.financeiro(id uuid primary key,tenant_id uuid,filho_id uuid,categoria text,tipo text,status text,valor numeric,data date,data_pagamento date,data_vencimento date,mensalidade_multa jsonb,lancamento_manual boolean);
      create function public.valor_mensalidade_na_data(valor numeric,vencimento date,multa jsonb,referencia date) returns numeric language sql as 'select valor';`);
    const migration=fs.readFileSync(new URL('../supabase/migrations/20261218193000_mercadopago_monthly_pilot.sql',import.meta.url),'utf8').replace(/^begin;\s*/i,'').replace(/commit;\s*$/i,'');
    // The CLI db query uses prepared statements; execute the transactional DDL
    // through a single DO statement, matching the production application path.
    await db.exec('do $axe_apply$ begin execute $axe_sql$'+migration+'$axe_sql$; end $axe_apply$;');
    const debt='30000000-0000-4000-8000-000000000001',child='20000000-0000-4000-8000-000000000001',id='40000000-0000-4000-8000-000000000001',other='40000000-0000-4000-8000-000000000002',hash='a'.repeat(64);
    await db.query(`insert into mp_monthly_connections(tenant_id,owner_id,collector_id,credentials,expires_at)values($1,$1,'123','encrypted',now()+interval '1 day')`,[tenant]);
    await db.query(`insert into financeiro(id,tenant_id,filho_id,categoria,tipo,status,valor,data,data_vencimento)values($1,$2,$3,'Mensalidade','entrada','pendente',10,current_date,current_date)`,[debt,tenant,child]);
    const reserve=(attempt:string,amount=1000)=>db.query<any>('select reserve_mp_monthly($1,$2,$3,$4,$5,$6) as p',[attempt,tenant,debt,'pix',hash,amount]);
    await assert.rejects(reserve(id,999));
    const first=await reserve(id);assert.equal(first.rows[0].p.id,id);
    assert.equal((await reserve(other)).rows[0].p.id,id,'second click must reuse the open reservation');
    await assert.rejects(db.query('select reserve_mp_monthly($1,$2,$3,$4,$5,$6)',[id,other,debt,'pix',hash,1000]));
    const sync=(status:string,amount=1000,collector='123',seconds=0)=>db.query<any>(`select sync_mp_monthly($1,'987',$2,$3,'BRL',$4,now(),now()+make_interval(secs=>$5)) as p`,[id,collector,amount,status,seconds]);
    await assert.rejects(sync('approved',999));await assert.rejects(sync('approved',1000,'456'));
    assert.equal((await sync('pending')).rows[0].p.settled,false);
    assert.equal((await sync('approved',1000,'123',1)).rows[0].p.settled,true);
    assert.equal((await sync('approved',1000,'123',2)).rows[0].p.settled,true);
    assert.equal((await db.query<any>('select status from financeiro where id=$1',[debt])).rows[0].status,'pago');
    assert.equal((await sync('pending',1000,'123',-10)).rows[0].p.status,'approved','old events cannot reverse approval');
    const partial=await db.query<any>(`select sync_mp_monthly($1,'987','123',1000,'BRL','approved',now(),now()+interval '2.5 seconds',500) as p`,[id]);
    assert.equal(partial.rows[0].p.needs_review,true,'partial refunds also require reconciliation');
    assert.equal((await sync('refunded',1000,'123',3)).rows[0].p.needs_review,true);
    assert.equal((await db.query<any>('select status from financeiro where id=$1',[debt])).rows[0].status,'pago','refund requires explicit reconciliation');
    await assert.rejects(reserve(other));
    const debt2='30000000-0000-4000-8000-000000000002',attempt2='40000000-0000-4000-8000-000000000003';
    await db.query(`insert into financeiro(id,tenant_id,filho_id,categoria,tipo,status,valor,data,data_vencimento)values($1,$2,$3,'Mensalidade','entrada','pendente',10,current_date,current_date)`,[debt2,tenant,child]);
    await db.query('select reserve_mp_monthly($1,$2,$3,$4,$5,$6)',[attempt2,tenant,debt2,'pix',hash,1000]);
    await db.query("update financeiro set status='cancelado' where id=$1",[debt2]);
    const cancelled=await db.query<any>(`select sync_mp_monthly($1,'988','123',1000,'BRL','approved',now(),now()) as p`,[attempt2]);
    assert.equal(cancelled.rows[0].p.needs_review,true);assert.equal(cancelled.rows[0].p.settled,false);
    assert.equal((await db.query<any>('select status from financeiro where id=$1',[debt2])).rows[0].status,'cancelado');
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select * from mp_monthly_connections'));
    await assert.rejects(db.query('select reserve_mp_monthly($1,$2,$3,$4,$5,$6)',[id,tenant,debt,'pix',hash,1000]));
    await db.exec('reset role');
  }finally{await db.close();}
});
