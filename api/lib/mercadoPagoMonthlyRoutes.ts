import type {Express,Request,Response} from 'express';
import type {SupabaseClient} from '@supabase/supabase-js';
import {randomBytes} from 'node:crypto';
import {requireAuthOrRespond} from './requireAuth.js';
import {canAccessEfiMonthlyCharge} from './efiMensalidadeAccess.js';
import {assertUserCanAccessTenant,isValidUuid} from './tenantAccess.js';
import {monthlyAmountOnDate} from '../../lib/manualFinance.js';
import {brazilFinancialToday} from '../../src/lib/financialOverview.js';
import {apiReadRateLimit,checkoutRateLimit,webhookRateLimit} from './rateLimit.js';
import {isMercadoPagoPilot,MERCADO_PAGO_PILOT_TENANT} from '../../lib/mercadoPagoMonthly.js';
import {mpConfig,mpHash,mpEncrypt,mpDecrypt,mpRequest,verifyMpSignature,MpApiError} from './mercadoPagoClient.js';
import {mpConnection,mpSellerToken,publicMpAttempt,reconcileMpAttempt,syncMpPayment} from './mercadoPagoMonthlyService.js';

const root='/api/v1/mercadopago';
function fail(res:Response,error:unknown){
  console.error('[MP monthly]',error instanceof Error?error.name:'failure');
  return res.status(503).json({error:'Não foi possível confirmar a operação. Consulte o pagamento antes de tentar novamente.'});
}
async function owner(sb:SupabaseClient,userId:string,tenant:string) {
  if(!isMercadoPagoPilot(tenant)||userId!==tenant)return false;
  const {data,error}=await sb.from('perfil_lider').select('id,is_blocked,deleted_at').eq('id',userId).maybeSingle();
  if(error)throw error;return !!data&&!data.is_blocked&&!data.deleted_at;
}
export function mpPayerInput(raw:any,method:string) {
  const email=String(raw?.payer?.email||'').trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.endsWith('.internal')||email.length>254)throw Error('Informe seu e-mail para o pagamento.');
  const type=String(raw?.payer?.identification?.type||'CPF'),number=String(raw?.payer?.identification?.number||'').replace(/\D/g,'');
  if(!['CPF','CNPJ'].includes(type)||number.length!==(type==='CPF'?11:14))throw Error('Informe o CPF ou CNPJ do pagador.');
  const payer={email,identification:{type,number}};
  if(method==='pix')return {payment_method_id:'pix',payer};
  const token=String(raw?.token||''),payment_method_id=String(raw?.payment_method_id||'');
  if(!/^[A-Za-z0-9_-]{8,256}$/.test(token)||!/^[A-Za-z0-9_]{2,50}$/.test(payment_method_id)||payment_method_id==='pix')throw Error('Revise os dados do cartão.');
  // Monthly contributions are one-off payments, never an implicit recurring mandate.
  return {token,payment_method_id,installments:1,...(raw.issuer_id?{issuer_id:String(raw.issuer_id).slice(0,30)}:{}),payer};
}
export function registerMercadoPagoMonthlyRoutes(app:Express,sb:SupabaseClient) {
  app.get(`${root}/connection`,apiReadRateLimit,async(req,res)=>{
    try {
      const user=await requireAuthOrRespond(sb,req,res);if(!user)return;
      const tenant=String(req.query.tenant_id||'');
      if(!isMercadoPagoPilot(tenant))return res.json({available:false,connected:false});
      if(!await assertUserCanAccessTenant(sb,user,tenant))return res.status(403).json({error:'Acesso negado.'});
      const connection=mpConfig().ready?await mpConnection(sb,tenant):null;
      const isOwner=await owner(sb,user.id,tenant);
      const reviews=isOwner&&connection?await sb.from('mp_monthly_payments').select('id',{count:'exact',head:true}).eq('tenant_id',tenant).eq('needs_review',true):null;
      if(reviews?.error)throw reviews.error;
      return res.json({available:true,configured:mpConfig().ready,connected:!!connection?.active,owner:isOwner,reviews:reviews?.count||0,
        ...(isOwner&&connection?{account:connection.collector_id}:{})});
    }catch(error){return fail(res,error);}
  });
  app.post(`${root}/oauth/start`,checkoutRateLimit,async(req,res)=>{
    try{
      const user=await requireAuthOrRespond(sb,req,res);if(!user)return;
      const tenant=String(req.body?.tenant_id||'');
      if(!await owner(sb,user.id,tenant))return res.status(403).json({error:'Somente o zelador titular do piloto pode conectar a conta.'});
      const cfg=mpConfig();if(!cfg.ready)return res.status(503).json({error:'A integração está aguardando configuração.'});
      const state=randomBytes(32).toString('base64url'),cookie=randomBytes(32).toString('base64url'),verifier=randomBytes(48).toString('base64url');
      const insert=await sb.from('mp_monthly_oauth').insert({state_hash:mpHash(state),cookie_hash:mpHash(cookie),tenant_id:tenant,owner_id:user.id,
        verifier:mpEncrypt(verifier,state),expires_at:new Date(Date.now()+600000).toISOString()});
      if(insert.error)throw insert.error;
      res.cookie('__Host-axecloud-mp',cookie,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:600000});
      const url=new URL('https://auth.mercadopago.com.br/authorization');
      url.search=new URLSearchParams({client_id:cfg.clientId,response_type:'code',platform_id:'mp',redirect_uri:cfg.redirectUri,state,
        code_challenge:Buffer.from(mpHash(verifier),'hex').toString('base64url'),code_challenge_method:'S256'}).toString();
      return res.json({url:url.toString()});
    }catch(error){return fail(res,error);}
  });
  app.get(`${root}/oauth/callback`,async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
    try{
      const cfg=mpConfig(),state=String(req.query.state||'');
      const cookie=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('__Host-axecloud-mp='))?.split('=')[1]||'';
      if(!cfg.ready||!cookie||!/^[\w-]{43}$/.test(state))throw Error('Autorização expirada.');
      const consumed=await sb.from('mp_monthly_oauth').delete().eq('state_hash',mpHash(state)).eq('cookie_hash',mpHash(cookie)).gt('expires_at',new Date().toISOString()).select('*').maybeSingle();
      if(consumed.error||!consumed.data)throw Error('Autorização expirada.');
      const pending=consumed.data;
      if(!await owner(sb,pending.owner_id,pending.tenant_id)||req.query.error||!req.query.code)throw Error('Conexão não autorizada.');
      const credentials=await mpRequest('/oauth/token',undefined,{client_id:cfg.clientId,client_secret:cfg.clientSecret,grant_type:'authorization_code',
        code:String(req.query.code),redirect_uri:cfg.redirectUri,code_verifier:mpDecrypt(pending.verifier,state)});
      if(!credentials.access_token||!credentials.refresh_token||!/^\d+$/.test(String(credentials.user_id))||!Number.isFinite(credentials.expires_in))throw Error('Credenciais inválidas.');
      const me=await mpRequest('/users/me',credentials.access_token);
      if(String(me.id)!==String(credentials.user_id))throw Error('Recebedor divergente.');
      const existing=await mpConnection(sb,pending.tenant_id);
      // Keep the same receiver throughout this pilot; old payments must remain reconcilable.
      if(existing&&existing.collector_id!==String(me.id))throw Error('Troca de recebedor exige conciliação das cobranças existentes.');
      const saved=await sb.from('mp_monthly_connections').upsert({tenant_id:pending.tenant_id,owner_id:pending.owner_id,collector_id:String(me.id),
        credentials:mpEncrypt(credentials,pending.tenant_id),expires_at:new Date(Date.now()+credentials.expires_in*1000).toISOString(),active:true,refresh_lock:null,refresh_until:null});
      if(saved.error)throw saved.error;
      res.clearCookie('__Host-axecloud-mp',{httpOnly:true,secure:true,sameSite:'lax',path:'/'});
      return res.redirect(303,`${cfg.origin}/dashboard?mercadopago=connected#financial-configs`);
    }catch{return res.status(400).type('html').send('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Conectar Mercado Pago</title><p>Não foi possível conectar a conta. Volte ao Axecloud e inicie a conexão novamente pelo mesmo navegador.</p><a href="/dashboard#financial-configs">Voltar ao Axecloud</a></html>');}
  });
  app.get(`${root}/monthly/context`,apiReadRateLimit,async(req,res)=>{
    try{
      const user=await requireAuthOrRespond(sb,req,res);if(!user)return;
      const tenant=String(req.query.tenant_id||''),debt=String(req.query.debt_id||'');
      if(!isMercadoPagoPilot(tenant)||!isValidUuid(debt)||!await canAccessEfiMonthlyCharge(sb,user,tenant,debt))return res.status(403).json({error:'Acesso negado à mensalidade.'});
      if(!mpConfig().ready||!(await mpConnection(sb,tenant))?.active)return res.status(409).json({error:'O recebimento online não está conectado.'});
      const current=await sb.from('mp_monthly_payments').select('*').eq('tenant_id',tenant).eq('debt_id',debt).not('status','in','(rejected,cancelled,refunded,charged_back)').maybeSingle();
      if(current.error)throw current.error;
      if(current.data)return res.json({publicKey:mpConfig().publicKey,payment:publicMpAttempt(await reconcileMpAttempt(sb,current.data))});
      const row=await sb.from('financeiro').select('valor,data_vencimento,mensalidade_multa,status').eq('id',debt).eq('tenant_id',tenant).single();
      if(row.error)throw row.error;
      if(!['pendente','pending','atrasado','overdue'].includes(row.data.status))return res.status(409).json({error:'Esta mensalidade não está em aberto.'});
      const amount=monthlyAmountOnDate(Number(row.data.valor),row.data.data_vencimento,row.data.mensalidade_multa as any,brazilFinancialToday());
      return res.json({publicKey:mpConfig().publicKey,amount});
    }catch(error){return fail(res,error);}
  });
  app.post(`${root}/monthly/pay`,checkoutRateLimit,async(req,res)=>{
    let attempt:any;
    try{
      const user=await requireAuthOrRespond(sb,req,res);if(!user)return;
      const {tenant_id:tenant,debt_id:debt,attempt_id:id,method}=req.body||{};
      if(!isMercadoPagoPilot(tenant)||!isValidUuid(String(debt))||!isValidUuid(String(id))||!['pix','card'].includes(method)
        ||!await canAccessEfiMonthlyCharge(sb,user,tenant,debt))return res.status(403).json({error:'Acesso negado à mensalidade.'});
      if(!mpConfig().ready)return res.status(503).json({error:'Pagamento temporariamente indisponível.'});
      let fields:any;
      try{fields=mpPayerInput(req.body.form,method);}catch(error){return res.status(400).json({error:(error as Error).message});}
      const hash=mpHash(JSON.stringify(fields));
      const reserved=await sb.rpc('reserve_mp_monthly',{p_id:id,p_tenant:tenant,p_debt:debt,p_method:method,p_hash:hash,p_expected:req.body.expected_amount_cents});
      if(reserved.error)return res.status(409).json({error:'Consulte a mensalidade antes de iniciar outro pagamento.'});
      attempt=reserved.data;
      if(attempt.id!==id||attempt.provider_id||!['creating','unknown'].includes(attempt.status))
        return res.json({payment:publicMpAttempt(await reconcileMpAttempt(sb,attempt))});
      const token=await mpSellerToken(sb,tenant);
      const result=await mpRequest('/v1/payments',token,{...fields,transaction_amount:attempt.amount_cents/100,
        ...(method==='card'?{three_d_secure_mode:'optional'}:{}),
        description:'Mensalidade da casa - Axecloud',external_reference:`axe-monthly:${attempt.id}`,
        notification_url:`${mpConfig().origin}/api/webhooks/mercadopago/monthly`,
        ...(method==='pix'?{date_of_expiration:new Date(Date.parse(attempt.created_at)+30*60000).toISOString()}:{}),
      },attempt.id);
      return res.json({payment:publicMpAttempt(await syncMpPayment(sb,result,attempt))});
    }catch(error){
      if(attempt){
        if(error instanceof MpApiError&&[400,422].includes(error.status)){
          // A definitive provider validation rejection created no payment.
          const rejected=await sb.from('mp_monthly_payments').update({status:'rejected'}).eq('id',attempt.id).in('status',['creating','unknown']).select('*').maybeSingle();
          if(!rejected.error&&rejected.data)return res.json({payment:publicMpAttempt(rejected.data)});
        }
        await sb.from('mp_monthly_payments').update({status:'unknown'}).eq('id',attempt.id).eq('status','creating');
        return res.status(503).json({attemptId:attempt.id,error:'A confirmação está pendente. Consulte esta tentativa antes de iniciar outro pagamento.'});}
      return fail(res,error);
    }
  });
  app.get(`${root}/monthly/status/:id`,apiReadRateLimit,async(req,res)=>{
    try{
      const user=await requireAuthOrRespond(sb,req,res);if(!user)return;
      if(!isValidUuid(req.params.id))return res.status(400).json({error:'Pagamento inválido.'});
      const result=await sb.from('mp_monthly_payments').select('*').eq('id',req.params.id).eq('tenant_id',MERCADO_PAGO_PILOT_TENANT).maybeSingle();
      if(result.error)throw result.error;
      const attempt=result.data;
      if(!attempt||!await canAccessEfiMonthlyCharge(sb,user,attempt.tenant_id,attempt.debt_id))return res.status(403).json({error:'Acesso negado.'});
      return res.json({payment:publicMpAttempt(await reconcileMpAttempt(sb,attempt))});
    }catch(error){return fail(res,error);}
  });
  app.post('/api/webhooks/mercadopago/monthly',webhookRateLimit,async(req,res)=>{
    try{
      const id=String(req.query['data.id']||'');
      if(!verifyMpSignature(id,String(req.headers['x-request-id']||''),String(req.headers['x-signature']||''),mpConfig().webhookSecret))return res.sendStatus(401);
      if(req.body?.type!=='payment')return res.json({received:true});
      const connection=await mpConnection(sb,MERCADO_PAGO_PILOT_TENANT);
      if(!connection)return res.json({received:true});
      const payment=await mpRequest(`/v1/payments/${id}`,await mpSellerToken(sb,MERCADO_PAGO_PILOT_TENANT));
      const attemptId=String(payment.external_reference||'').match(/^axe-monthly:([a-f0-9-]{36})$/)?.[1];
      if(!attemptId)return res.json({received:true});
      const attempt=await sb.from('mp_monthly_payments').select('*').eq('id',attemptId).eq('tenant_id',MERCADO_PAGO_PILOT_TENANT).maybeSingle();
      if(attempt.error)throw attempt.error;
      if(!attempt.data)return res.status(503).json({error:'Aguardando registro da cobrança.'});
      await syncMpPayment(sb,payment,attempt.data);
      return res.json({received:true});
    }catch(error){return fail(res,error);}
  });
}
