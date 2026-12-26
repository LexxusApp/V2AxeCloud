import test from 'node:test';
import assert from 'node:assert/strict';
import { validatedPixConfig } from '../api/lib/pixConfigValidation.ts';
import { normalizePixKey } from '../src/lib/pixPayload.ts';

const base = { chave_pix: ' CASA@EXAMPLE.INVALID ', tipo_chave: 'email', nome_beneficiario: ' Casa de teste ', valor_mensalidade: '103.25', dia_vencimento: '10', mensalidade_ativa: true };
test('Pix aceita valores em centavos e normaliza a mesma chave usada no código do membro', () => {
  assert.deepEqual(validatedPixConfig(base), {...base, chave_pix:'casa@example.invalid', nome_beneficiario:'Casa de teste', valor_mensalidade:103.25, dia_vencimento:10});
  assert.deepEqual(validatedPixConfig({mensalidade_ativa:false}),{mensalidade_ativa:false});
  assert.deepEqual(validatedPixConfig({valor_mensalidade:100,dia_vencimento:31}),{valor_mensalidade:100,dia_vencimento:31});
});
test('Pix rejeita valores truncados, não finitos e tipos inválidos antes de gravar', () => {
  for (const value of ['',0,-1,Infinity,NaN,'100abc','1,50','1e3',true,[],{},'2.999',1000000000]) assert.throws(()=>validatedPixConfig({...base,valor_mensalidade:value}));
  for (const day of [0,32,10.5,'10abc',true,null]) assert.throws(()=>validatedPixConfig({...base,dia_vencimento:day}));
  assert.throws(()=>validatedPixConfig({...base,mensalidade_ativa:'false'}));
  assert.throws(()=>validatedPixConfig({chave_pix:base.chave_pix}));
  assert.throws(()=>validatedPixConfig({}));
});
test('CPF e CNPJ precisam de dígitos verificadores válidos, inclusive CNPJ alfanumérico', () => {
  for(const [type,key] of [['cpf','11111111111'],['cpf','12345678900'],['cnpj','12345678000190'],['cnpj','12ABC34501DE36']]) assert.throws(()=>normalizePixKey(key,type));
  assert.equal(normalizePixKey('123.456.789-09','cpf'),'12345678909');
  assert.equal(normalizePixKey('00.038.166/0001-05','cnpj'),'00038166000105');
  assert.equal(normalizePixKey('12.abc.345/01de-35','cnpj'),'12ABC34501DE35');
  assert.equal(normalizePixKey('(11) 91234-5678','phone'),'+5511912345678');
});
