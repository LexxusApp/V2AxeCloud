import {createHash,createHmac,randomBytes,createCipheriv,createDecipheriv,timingSafeEqual} from 'node:crypto';
export const mpHash = (value: string) => createHash('sha256').update(value).digest('hex');
export function mpConfig() {
  const clientId=process.env.MP_CLIENT_ID||'',clientSecret=process.env.MP_CLIENT_SECRET||'';
  const publicKey=process.env.MP_PUBLIC_KEY||'',webhookSecret=process.env.MP_WEBHOOK_SECRET||'';
  const key=Buffer.from(process.env.MP_TOKEN_ENCRYPTION_KEY||'','base64');
  const origin=process.env.MP_APP_ORIGIN||'https://axecloud.com.br';
  if(!/^https:\/\/[^/]+$/.test(origin))throw Error('Origem de pagamento inválida.');
  return {clientId,clientSecret,publicKey,webhookSecret,key,origin,
    redirectUri:`${origin}/api/v1/mercadopago/oauth/callback`,
    ready:process.env.MP_MONTHLY_ENABLED==='true'&&!!clientId&&!!clientSecret&&!!publicKey&&!!webhookSecret&&key.length===32};
}
export function mpEncrypt(value: unknown, scope: string) {
  const key=mpConfig().key;if(key.length!==32)throw Error('Criptografia de pagamento indisponível.');
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from(scope));
  const data=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64');
}
export function mpDecrypt(value: string,scope: string): any {
  const raw=Buffer.from(value,'base64'),decipher=createDecipheriv('aes-256-gcm',mpConfig().key,raw.subarray(0,12));
  decipher.setAAD(Buffer.from(scope));decipher.setAuthTag(raw.subarray(12,28));
  return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)),decipher.final()]).toString('utf8'));
}
export class MpApiError extends Error {
  constructor(public status:number){super('O Mercado Pago não confirmou a operação.');}
}
export async function mpRequest(path:string,token?:string,body?:unknown,idempotencyKey?:string):Promise<any> {
  if(!/^\/(?:oauth\/token|users\/me|v1\/payments(?:\/[0-9]+|\/search(?:\?.*)?)?)$/.test(path))throw Error('Endpoint inválido.');
  const response=await fetch(`https://api.mercadopago.com${path}`,{
    method:body?'POST':'GET',signal:AbortSignal.timeout(20000),
    headers:{Accept:'application/json',...(token?{Authorization:`Bearer ${token}`} :{}),
      ...(body?{'Content-Type':'application/json'}:{}),...(idempotencyKey?{'X-Idempotency-Key':idempotencyKey}:{})},
    ...(body?{body:JSON.stringify(body)}:{})
  });
  if(!response.ok){await response.body?.cancel();throw new MpApiError(response.status);}
  return response.json();
}
export function verifyMpSignature(id:string,requestId:string,signature:string,secret:string,now=Date.now()) {
  const fields=Object.fromEntries(signature.split(',').map(item=>item.trim().split('=')));
  if(!secret||!/^\d+$/.test(id)||!requestId||!/^\d+$/.test(fields.ts||'')||!/^[a-f0-9]{64}$/.test(fields.v1||''))return false;
  const timestamp=Number(fields.ts)*(fields.ts.length<=10?1000:1);
  if(Math.abs(now-timestamp)>300000)return false;
  const expected=createHmac('sha256',secret).update(`id:${id};request-id:${requestId};ts:${fields.ts};`).digest();
  return timingSafeEqual(expected,Buffer.from(fields.v1,'hex'));
}
