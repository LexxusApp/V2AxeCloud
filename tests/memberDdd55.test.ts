import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeChildPayload } from '../api/lib/tenantAccess';
import { normalizeBrWhatsAppMsisdn, normalizeBrWhatsAppNational, previewBrWhatsAppMsisdn } from '../src/lib/whatsappPhone';
import { normalizeMemberPhone, memberPhoneIdentity } from '../lib/memberPhone';
import { memberIdentifierMatches } from '../api/lib/memberAccessPassword';
import { resolveFilhoCredentials } from '../api/lib/filhoLoginRoute';

const national='55999652856',destination='55'+national;
test('DDD 55 is retained in national input and has one additional country code for WhatsApp',()=>{
  for(const input of [national,'(55) 99965-2856',destination,'+55 (55) 99965-2856','0055 55 99965-2856']){
    assert.equal(normalizeMemberPhone(input),national,input);
    assert.equal(normalizeChildPayload({whatsapp_phone:input}).whatsapp_phone,national,input);
    assert.equal(normalizeBrWhatsAppNational(input),national,input);
    assert.equal(normalizeBrWhatsAppMsisdn(input),destination,input);
    assert.equal(previewBrWhatsAppMsisdn(input),destination,input);
    assert.equal(memberPhoneIdentity(input),destination,input);
  }
});
test('legacy 10-digit mobile with DDD 55 retains its area code while adding the missing mobile nine',()=>{
  assert.equal(normalizeBrWhatsAppMsisdn('5599652856'),destination);
  assert.equal(normalizeChildPayload({whatsapp_phone:'5599652856'}).whatsapp_phone,national);
});
test('modern member login accepts national and international forms of the RS number',()=>{
  const child={id:'a1b2c3d4-1111-4111-8111-111111111111',whatsapp_phone:national};
  assert(memberIdentifierMatches(child,national));
  assert(memberIdentifierMatches(child,'+55 (55) 99965-2856'));
  assert(!memberIdentifierMatches(child,'11999652856'));
});
test('legacy CPF login distinguishes DDD 55 from another DDD with identical trailing digits and CPF prefix',async()=>{
  const rows=[{id:'rs',nome:'RS',cpf:'98765432100',whatsapp_phone:national},{id:'sp',nome:'SP',cpf:'98765499900',whatsapp_phone:'11999652856'}];
  const db:any={from:()=>({select(){return this;},or(){return this;},then(resolve:any){resolve({data:rows,error:null});}})};
  for(const input of [national,'+55 (55) 99965-2856']) assert.equal((await resolveFilhoCredentials(db,input,'987654')).child?.id,'rs');
  assert.equal((await resolveFilhoCredentials(db,'11999652856','987654')).child?.id,'sp');
});
