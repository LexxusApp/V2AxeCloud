import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRenewalCharge, renewalJson, renewalAccessActive, RenewalSessionError, endedRenewalCharge } from '../src/lib/subscriptionRenewal';
const charge={txid:'ValidPixCharge123',copyPaste:'000201'+ '1234567890'.repeat(8),billingCycle:'monthly',status:'ATIVA'};

test('renewal accepts copy-and-paste without a QR image and rejects another billing period',()=>{
  assert.equal(parseRenewalCharge(charge,'monthly').qrCodeDataUrl,null);
  assert.throws(()=>parseRenewalCharge(charge,'annual'));
  assert.throws(()=>parseRenewalCharge({...charge,txid:'../other'},'monthly'));
  assert.throws(()=>parseRenewalCharge({...charge,copyPaste:'short'},'monthly'));
});
test('untrusted QR markup never becomes an image URL',()=>{
  assert.equal(parseRenewalCharge({...charge,qrCodeDataUrl:'https://untrusted.example/qr.svg'},'monthly').qrCodeDataUrl,null);
  assert.equal(parseRenewalCharge({...charge,qrCodeDataUrl:'data:image/svg+xml,<svg></svg>'},'monthly').qrCodeDataUrl,null);
  assert.equal(parseRenewalCharge({...charge,qrCodeDataUrl:'data:image/png;base64,aGVsbG8='},'monthly').qrCodeDataUrl,'data:image/png;base64,aGVsbG8=');
});
test('expired identity is distinct from a recoverable payment error',async()=>{
  await assert.rejects(renewalJson(async()=>new Response('{}',{status:401}),'/context'),RenewalSessionError);
  await assert.rejects(renewalJson(async()=>Response.json({error:'Provedor indisponível'},{status:503}),'/pix'),/serviço de pagamento está indisponível/);
  await assert.rejects(renewalJson(async()=>new Response('<html>offline</html>'),'/pix'),/incompleta/);
});
test('only explicit server confirmation releases access; failed reads never imply payment',async()=>{
  for(const active of [false,'true',1,null,undefined]){
    const request=async()=>Response.json({active});
    if(active===false)assert.equal(await renewalAccessActive(request,'tenant'),false);
    else await assert.rejects(renewalAccessActive(request,'tenant'));
  }
  let path='';assert.equal(await renewalAccessActive(async p=>{path=p;return Response.json({active:true});},'house/other'),true);
  assert.ok(path.endsWith('house%2Fother'));
  await assert.rejects(renewalAccessActive(async()=>new Response('{}',{status:403}),'tenant'));
});
test('expired and removed charges offer recovery without treating an open charge as paid',()=>{
  assert.equal(endedRenewalCharge('ATIVA'),false);
  for(const status of ['EXPIRADA','REMOVIDA_PELO_USUARIO_RECEBEDOR','CANCELADA','REFUNDED'])assert.equal(endedRenewalCharge(status),true);
});
