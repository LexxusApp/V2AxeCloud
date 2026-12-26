import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMemberPhone, memberPhoneIdentity, formatMemberPhone, maskMemberPhoneInput } from '../lib/memberPhone';
import { normalizeBrWhatsAppNational, normalizeBrWhatsAppMsisdn, previewBrWhatsAppMsisdn } from '../src/lib/whatsappPhone';
import { normalizeChildPayload } from '../api/lib/tenantAccess';
import { memberIdentifierMatches, hashMemberPassword, findMemberByAccessPassword } from '../api/lib/memberAccessPassword';
import { resolveFilhoCredentials } from '../api/lib/filhoLoginRoute';
import { normalizeBrazilMsisdn } from '../api/lib/welcomeMessage';

test('international input survives storage and outbound WhatsApp without an invented Brazilian prefix', () => {
  for (const [input, stored] of [
    ['+34 612 345 678', '+34612345678'], ['0034 612 345 678', '+34612345678'],
    ['+351 912 345 678', '+351912345678'], ['+44 7911 123456', '+447911123456'],
    ['+1 202 555 0123', '+12025550123'], ['+33 6 12 34 56 78', '+33612345678'],
  ]) {
    assert.equal(normalizeMemberPhone(input), stored);
    const payload = normalizeChildPayload({ whatsapp_phone: input });
    assert.equal(payload.whatsapp_phone, stored);
    assert.equal(normalizeBrWhatsAppNational(input), stored);
    assert.equal(normalizeBrWhatsAppMsisdn(String(payload.whatsapp_phone)), stored.slice(1));
    assert.equal(normalizeBrazilMsisdn(String(payload.whatsapp_phone)), stored.slice(1));
    assert.equal(previewBrWhatsAppMsisdn(input), stored.slice(1));
  }
});

test('Brazilian existing numbers retain national storage and the same WhatsApp destination', () => {
  for (const input of ['(11) 98765-4321', '11987654321', '+55 11 98765-4321', '5511987654321', '0055 11 98765-4321']) {
    assert.equal(normalizeMemberPhone(input), '11987654321');
    assert.equal(normalizeChildPayload({whatsapp_phone:input}).whatsapp_phone, '11987654321');
    assert.equal(normalizeBrWhatsAppMsisdn(input), '5511987654321');
  }
  assert.equal(normalizeChildPayload({whatsapp_phone:'(11) 8765-4321'}).whatsapp_phone, '11987654321');
});

test('invalid, incomplete, oversized, extension and non-phone inputs are rejected instead of guessed', () => {
  for (const input of ['+999 612345678', '+34 612', '+34 000000000', '+1234567890123456', '+34 612345678 ext 3', 'call +34 612345678', '+34+612345678', '34612345678']) {
    assert.equal(normalizeMemberPhone(input), null, input);
  }
  for (const input of ['+999612345678', '+34 612', '+34+612345678']) assert.throws(()=>normalizeChildPayload({whatsapp_phone:input}));
  assert.equal(normalizeChildPayload({whatsapp_phone:''}).whatsapp_phone, null);
});

test('input and display preserve foreign digits and the country code', () => {
  assert.equal(maskMemberPhoneInput('+34 612 345 678'), '+34 612 345 678');
  assert.equal(maskMemberPhoneInput('+'), '+');
  assert.equal(formatMemberPhone('+34612345678'), '+34 612 34 56 78');
  assert.equal(memberPhoneIdentity('+34 612 345 678'), '34612345678');
});

test('member login compares complete international identities, including country, and still checks the password', async () => {
  const child={id:'a1b2c3d4-1111-4111-8111-111111111111',nome:'QA Internacional',email:'member@example.test',whatsapp_phone:'+34612345678',data_entrada:'2026-11-28'};
  assert(memberIdentifierMatches(child, '+34 612 345 678'));
  assert(memberIdentifierMatches(child, '0034 612345678'));
  assert(!memberIdentifierMatches(child, '+33 6 12 34 56 78'));
  assert(!memberIdentifierMatches(child, '34612345678'));
  const password='MemberPhone@2026', hash=await hashMemberPassword(password);
  const db:any={rpc:async()=>({data:[child],error:null}),from:()=>({select(){return this;},in:async()=>({data:[{filho_id:child.id,password_hash:hash}],error:null})})};
  assert.equal((await findMemberByAccessPassword(db,'+34612345678',password))?.id,child.id);
  assert.equal(await findMemberByAccessPassword(db,'+34612345678','WrongPhone@2026'),null);
});

test('legacy CPF login does not choose a foreign account just because eight trailing digits match', async () => {
  const child={id:'a1b2c3d4-1111-4111-8111-111111111111',nome:'QA Internacional',cpf:'98765432100',whatsapp_phone:'+34612345678'};
  const db:any={from:()=>({select(){return this;},or(){return this;},then(resolve:any){resolve({data:[child],error:null});}})};
  assert.equal((await resolveFilhoCredentials(db,'+34612345678','987654')).child?.id,child.id);
  assert.equal((await resolveFilhoCredentials(db,'+33612345678','987654')).child,null);
});
