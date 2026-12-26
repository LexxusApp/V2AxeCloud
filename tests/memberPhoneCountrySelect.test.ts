import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneCountries, composeCountryPhone, splitCountryPhone, formatCountryNational } from '../lib/memberPhoneInput';
import { normalizeMemberPhone } from '../lib/memberPhone';
import { normalizeChildPayload } from '../api/lib/tenantAccess';

test('country options contain country names and calling codes with Brazil as the default first option',()=>{
  assert.equal(phoneCountries[0].code,'BR');assert.equal(phoneCountries[0].callingCode,'55');
  assert.equal(phoneCountries.find(c=>c.code==='ES')?.name,'Espanha');
  assert.equal(new Set(phoneCountries.map(c=>c.code)).size,phoneCountries.length);
  assert(phoneCountries.length>200);
});

test('Brazil country selection never consumes national RS area code 55',()=>{
  for(const input of ['55999652856','(55) 99965-2856','5555999652856']){
    const combined=composeCountryPhone('BR',input);assert.equal(normalizeMemberPhone(combined),'55999652856');
    assert.equal(normalizeChildPayload({whatsapp_phone:combined}).whatsapp_phone,'55999652856');
  }
  assert.equal(formatCountryNational('BR','55999652856'),'(55) 99965-2856');
});

test('selected countries create canonical destinations and handle national trunk prefixes',()=>{
  for(const [country,national,expected]of [['ES','612 345 678','+34612345678'],['PT','912345678','+351912345678'],['GB','07911 123456','+447911123456'],['FR','06 12 34 56 78','+33612345678'],['US','2025550123','+12025550123']]as const){
    assert.equal(composeCountryPhone(country,national),expected);
    assert.equal(normalizeChildPayload({whatsapp_phone:composeCountryPhone(country,national)}).whatsapp_phone,expected);
  }
});

test('editing and pasting detect the country while retaining the complete national number',()=>{
  assert.deepEqual(splitCountryPhone('+34 612 345 678'),{country:'ES',national:'612345678'});
  assert.deepEqual(splitCountryPhone('00351 912345678'),{country:'PT',national:'912345678'});
  assert.deepEqual(splitCountryPhone('+55 (55) 99965-2856'),{country:'BR',national:'55999652856'});
  assert.deepEqual(splitCountryPhone('55999652856'),{country:'BR',national:'55999652856'});
  assert.deepEqual(splitCountryPhone(''),{country:'BR',national:''});
});

test('clearing and changing country preserve input without silently accepting an invalid national number',()=>{
  assert.equal(composeCountryPhone('ES',''),'');
  assert.equal(composeCountryPhone('PT','55999652856'),'+35155999652856');
  assert.equal(normalizeMemberPhone(composeCountryPhone('PT','55999652856')),null);
  assert.equal(splitCountryPhone('+').national,'+');
});
