import test from'node:test';import assert from'node:assert/strict';import{randomUUID}from'node:crypto';
import{createCareDatabase}from'./helpers/careDatabaseFixture';
const tenant='fad75b91-d2eb-4805-b5a3-c19e8a073bed';
test('walk-in registration needs no service, opening hours or portal; note and pending charge are atomic and idempotent',async()=>{
 const db=await createCareDatabase();try{
  await db.query('insert into perfil_lider(id,tenant_id,nome_terreiro) values($1,$1,$2)',[tenant,'Casa Teste']);
  const mutate=async(action:string,input:any,request=randomUUID(),actor=tenant)=>(await db.query<any>('select care_mutate($1::uuid,$2::uuid,$3::uuid,$4,$5::jsonb,null) result',[actor,tenant,request,action,JSON.stringify(input)])).rows[0].result;
  const person=(await mutate('person.save',{name:'Consulente presencial'})).data.id;
  const input={person_id:person,occurred_at:'2026-11-30T12:00:00-03:00',encounter_type:'Búzios',entity:'',private_notes:'SEGREDO',guidance:'Orientação',suggested_work:'Trabalho sugerido',shared:false,amount_cents:5000},request=randomUUID();
  const result=await mutate('encounter.register',input,request);assert.equal((await mutate('encounter.register',input,request)).replayed,true);
  assert.equal((await db.query<any>('select count(*)::int n from care_notes')).rows[0].n,1);
  const ap=(await db.query<any>('select * from care_appointments where id=$1',[result.data.appointment_id])).rows[0];assert.equal(ap.walk_in,true);assert.equal(ap.status,'completed');assert.equal(ap.service_id,null);
  const charge=(await db.query<any>('select * from care_charges')).rows[0];assert.equal(charge.status,'pending');assert.equal(Number(charge.amount_cents),5000);
  const ledger=(await db.query<any>('select descricao,status from financeiro')).rows[0];assert.equal(ledger.status,'pendente');assert.ok(!JSON.stringify(ledger).includes('SEGREDO'));
  await mutate('identity.link',{person_id:person,phone:'+5511999991122'});
  const overview=(await db.query<any>('select care_read(null,$1,$2,null,$3) result',[tenant,'portal_overview',person])).rows[0].result;
  assert.equal(overview.appointments.length,0,'walk-in history is not shown as a one-minute booking');assert.equal(overview.charges.length,1);assert.equal(overview.guidance.length,0,'publication is explicit');
  const free=await mutate('encounter.register',{...input,amount_cents:0});assert.equal(free.data.charge_id,null);assert.equal((await db.query<any>('select count(*)::int n from care_charges')).rows[0].n,1);
  await assert.rejects(()=>mutate('encounter.register',{...input,private_notes:'x'.repeat(12001)}));
  assert.equal((await db.query<any>('select count(*)::int n from care_appointments')).rows[0].n,2,'invalid note rolls back its appointment and charge');
  assert.equal((await db.query<any>('select count(*)::int n from care_charges')).rows[0].n,1);
  await assert.rejects(()=>mutate('encounter.register',{...input,occurred_at:'2099-01-01T12:00:00Z'}));
  await assert.rejects(()=>mutate('encounter.register',{...input,person_id:randomUUID()}));
  const actor=randomUUID(),child=randomUUID();await db.query('insert into filhos_de_santo values($1,$2,$3,$3,$4,$5,$6)',[child,actor,tenant,'Ativo','Auxiliar','test@example.test']);
  await db.query('insert into piloto_coadministradores(tenant_id,filho_id,user_id,ativo,permissoes) values($1,$2,$3,true,$4)',[tenant,child,actor,JSON.stringify({care_records:'gerenciar'})]);
  await assert.rejects(()=>mutate('encounter.register',input,randomUUID(),actor));
  assert.equal((await db.query<any>('select count(*)::int n from care_notes')).rows[0].n,2,'financial denial leaves no partial note');
  await mutate('encounter.register',{...input,amount_cents:0},randomUUID(),actor);
  await db.query('update piloto_coadministradores set permissoes=$2::jsonb where user_id=$1',[actor,JSON.stringify({finance:'gerenciar'})]);
  await assert.rejects(()=>mutate('encounter.register',{...input,amount_cents:0},randomUUID(),actor));
 }finally{await db.close();}
});
test('in-person acceptance records actor and version, reserves atomically and never requires a portal identity',async()=>{
 const db=await createCareDatabase();try{
  await db.query('insert into perfil_lider(id,tenant_id,nome_terreiro) values($1,$1,$2)',[tenant,'Casa Teste']);
  const mutate=async(action:string,input:any,request=randomUUID())=>(await db.query<any>('select care_mutate($1::uuid,$1::uuid,$2::uuid,$3,$4::jsonb,null) result',[tenant,request,action,JSON.stringify(input)])).rows[0].result;
  const person=(await mutate('person.save',{name:'Consulente presencial'})).data.id,item=randomUUID();
  await db.query('insert into almoxarifado(id,tenant_id,lider_id,item,quantidade_atual) values($1,$2,$2,$3,1)',[item,tenant,'Material']);
  const quote=async()=>(await mutate('quote.save',{person_id:person,items:[{name:'Trabalho',quantity:1,unit_price_cents:8000}],materials:[{item_id:item,quantity_milli:1000}]})).data.id;
  const id=await quote(),approval={id,version:1,consent_confirmed:true,acceptance_note:'Consulente autorizou presencialmente o orçamento apresentado.'};
  await assert.rejects(()=>mutate('quote.accept_in_person',{...approval,consent_confirmed:false}));
  await assert.rejects(()=>mutate('quote.accept_in_person',{...approval,version:2}));
  const request=randomUUID();await mutate('quote.accept_in_person',approval,request);assert.equal((await mutate('quote.accept_in_person',approval,request)).replayed,true);
  const q=(await db.query<any>('select * from care_quotes where id=$1',[id])).rows[0];assert.equal(q.status,'approved');assert.equal(q.acceptance_method,'presencial');assert.equal(q.accepted_by_actor,tenant);assert.ok(q.accepted_at);
  assert.equal((await db.query<any>('select count(*)::int n from care_charges where quote_id=$1',[id])).rows[0].n,1);
  const second=await quote();await assert.rejects(()=>mutate('quote.accept_in_person',{...approval,id:second}));
  assert.equal((await db.query<any>('select status from care_quotes where id=$1',[second])).rows[0].status,'draft');
  assert.equal((await db.query<any>('select count(*)::int n from care_reservations where quote_id=$1',[second])).rows[0].n,0);
  assert.equal((await db.query<any>('select count(*)::int n from care_audit where action=$1',['quote.accept_in_person'])).rows[0].n,1);
 }finally{await db.close();}
});
