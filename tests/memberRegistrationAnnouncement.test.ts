import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {activeRegistrationHouse,registrationOwnerPhone,registrationAnnouncementKey} from '../lib/memberRegistrationAnnouncement';
import {notificationTitle,notificationTab} from '../design-systems/menu-local-20261029/notificationRouting';

test('comunicado: somente casas ativas e titulares; bloqueados, excluídos e vencidos ficam fora',()=>{
  const id=randomUUID(),now=Date.parse('2026-12-07T15:00:00Z');
  const house={id,tenant_id:id,nome_terreiro:'Casa',role:'admin',is_blocked:false};
  const sub={id,status:'active',plan:'premium',expires_at:'2027-01-01T00:00:00Z'};
  assert.equal(activeRegistrationHouse(house,sub,now),true);
  for(const p of [{...house,is_blocked:true},{...house,deleted_at:'2026-12-01'},{...house,role:'filho'},{...house,tenant_id:randomUUID()}])assert.equal(activeRegistrationHouse(p,sub,now),false);
  for(const s of [{...sub,status:'pending'},{...sub,status:'cancelled'},{...sub,expires_at:'2026-12-01'},{...sub,id:randomUUID()},{...sub,expires_at:'invalid'}])assert.equal(activeRegistrationHouse(house,s,now),false);
  assert.equal(activeRegistrationHouse(house,{...sub,plan:'cortesia',expires_at:'2026-12-01'},now),true);
  assert.equal(activeRegistrationHouse(house,undefined,now),false);
});
test('comunicado: contato do titular e idempotência por número, sem recorrer aos telefones dos membros',()=>{
  assert.equal(registrationOwnerPhone({whatsapp:'(11) 99999-9999'}),'5511999999999');
  assert.equal(registrationOwnerPhone({whatsapp:'invalido'},{user_metadata:{whatsapp:'+34 612 345 678'}}),'34612345678');
  assert.equal(registrationOwnerPhone({}),null);
  assert.equal(registrationAnnouncementKey('5511999999999'),registrationAnnouncementKey(registrationOwnerPhone({whatsapp:'+55 11 99999-9999'})!));
});
test('sino: o aviso de autocadastro abre a corrente e tem título próprio, preservando outras notificações',()=>{
  const notice={tipo:'membro_autocadastro',mensagem:'Maria concluiu o autocadastro.'};
  assert.equal(notificationTitle(notice),'Novo membro na corrente');
  assert.equal(notificationTab(notice),'children');
  assert.equal(notificationTab({tipo:'aviso_gira'}),'calendar');
  assert.equal(notificationTitle({tipo:'gira_presenca_confirmada'}),'Presença confirmada na gira');
  assert.equal(notificationTab({tipo:'unknown',link:'https://evil.invalid/admin'}),'dashboard');
});
