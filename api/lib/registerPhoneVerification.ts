import {createHash,createHmac,randomBytes,randomInt,randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Express,Request,Response} from 'express';
import {authRateLimit} from './rateLimit.js';
import {resolveClientIp} from './clientIp.js';
import {brazilPhoneMsisdn} from '../../lib/brazilPhone.js';
import {sendMetaCloudTemplate,isMetaCloudDirectConfigured} from './metaCloudSend.js';
import {sendComteleSms,isComteleConfigured} from './comteleSms.js';
import {buildForgotPasswordOtpComponents,resolveMetaTemplateLanguage} from './whatsappMetaCloud.js';
import {getSupabaseServerUrl,getSupabaseServerAnonKey,getSupabaseServerServiceKey} from './supabaseServerEnv.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
function secret(){const key=String(process.env.REGISTER_OTP_HMAC_SECRET||getSupabaseServerServiceKey()||'');if(key.length<32)throw Error('Confirmação indisponível.');return key;}
function otpHash(id:string,phone:string,code:string,key=secret()){return createHmac('sha256',key).update(`register:${id}:${phone}:${code}`).digest('hex');}
export function normalizeRegistrationPhone(value:unknown){const phone=brazilPhoneMsisdn(value);return phone&&/^55\d{2}9\d{8}$/.test(phone)?phone:null;}
export const registrationPhoneRequired=()=>process.env.REGISTER_PHONE_VERIFICATION_REQUIRED==='1';
const problem=(status:number,error:string,code?:string,retryAfter?:number)=>Object.assign(Error(error),{status,code,retryAfter});
type Channel='whatsapp'|'sms';
type Send=(phone:string,code:string,channel:Channel)=>Promise<void>;
function registrationTemplate(){
  return (process.env.WA_META_TEMPLATE_REGISTER_PHONE ?? 'recuperar_senha_axecloud').trim();
}
async function sendCode(phone:string,code:string,channel:Channel){
  if(channel==='sms'){
    const sent=await sendComteleSms({phone,message:`AxeCloud: seu codigo de cadastro e ${code}. Valido por 10 minutos. Nao compartilhe.`,tag:'register_otp',custom:'registration_phone',signal:AbortSignal.timeout(20000)});
    if(!sent.success)throw Error('Não foi possível solicitar o SMS.');return;
  }
  const template=registrationTemplate();
  if(!template||!isMetaCloudDirectConfigured())throw Error('Canal indisponível.');
  await sendMetaCloudTemplate(phone,template,resolveMetaTemplateLanguage(),buildForgotPasswordOtpComponents('',code),{source:'registration_otp'},{sensitive:true});
}

// Injectable sender/key support isolated tests; production never receives them
// from the request. Plaintext codes and proofs are never persisted or logged.
export function registrationPhoneService(sb:SupabaseClient,send:Send=sendCode,key=secret()){
  return {
    async issue(rawPhone:unknown,channel:Channel,ip:string){
      const phone=normalizeRegistrationPhone(rawPhone);if(!phone)throw problem(400,'Informe um celular brasileiro válido com DDD.');
      const id=randomUUID(),code=String(randomInt(0,1000000)).padStart(6,'0');
      const result=await sb.rpc('registration_phone_issue',{p_id:id,p_phone:phone,p_channel:channel,p_code_hash:otpHash(id,phone,code,key),p_ip_hash:createHmac('sha256',key).update(`register-ip:${ip}`).digest('hex')});
      if(result.error)throw problem(503,'Confirmação indisponível. Tente novamente mais tarde.');
      if(!result.data?.ok)throw problem(429,'Aguarde antes de solicitar outro código.',undefined,Number(result.data?.retryAfter)||60);
      try{
        await send(phone,code,channel);
        const saved=await sb.from('registration_phone_challenges').update({sent_at:new Date().toISOString()}).eq('id',id);
        if(saved.error)throw Error('Confirmação indisponível.');
      }catch{
        await sb.from('registration_phone_challenges').update({expires_at:new Date(0).toISOString(),sent_at:null}).eq('id',id);
        throw problem(503,`Não foi possível enviar por ${channel==='sms'?'SMS':'WhatsApp'}. Aguarde e tente novamente.`);
      }
      return {challengeId:id,expiresAt:result.data.expiresAt,retryAfter:60};
    },
    async verify(id:unknown,code:unknown){
      if(!uuid.test(String(id))||!/^\d{6}$/.test(String(code)))throw problem(400,'Confira o código de 6 dígitos.');
      const row=await sb.from('registration_phone_challenges').select('phone').eq('id',String(id)).maybeSingle();
      if(row.error)throw problem(503,'Confirmação indisponível.');
      if(!row.data)throw problem(400,'Código inválido ou expirado. Solicite um novo código.');
      const token=randomBytes(32).toString('base64url');
      const result=await sb.rpc('registration_phone_verify',{p_id:String(id),p_code_hash:otpHash(String(id),row.data.phone,String(code),key),p_proof_hash:hash(token)});
      if(result.error)throw problem(503,'Confirmação indisponível.');
      if(!result.data?.ok)throw problem(400,'Código inválido, expirado ou sem tentativas. Solicite um novo código.');
      return {verificationToken:token,expiresAt:result.data.expiresAt};
    },
    async consume(rawPhone:unknown,token:unknown){
      const phone=normalizeRegistrationPhone(rawPhone);
      if(!phone||!/^[A-Za-z0-9_-]{43}$/.test(String(token)))throw problem(400,'Confirme seu celular antes de criar a conta.','PHONE_VERIFICATION_REQUIRED');
      const result=await sb.rpc('registration_phone_consume',{p_phone:phone,p_proof_hash:hash(String(token))});
      if(result.error)throw problem(503,'Confirmação indisponível.');
      if(result.data!==true)throw problem(400,'A confirmação expirou ou já foi usada. Confirme o celular novamente.','PHONE_VERIFICATION_INVALID');
    },
  };
}
function fail(res:Response,error:unknown){
  const e=error as {status?:number;message?:string;code?:string;retryAfter?:number};
  if(e.retryAfter)res.setHeader('Retry-After',String(e.retryAfter));
  return res.status(e.status||503).json({error:e.status?e.message:'Confirmação indisponível. Tente novamente mais tarde.',...(e.code?{code:e.code}:{})});
}
export function registerPhoneVerificationRoutes(app:Express,sb:SupabaseClient){
  app.post('/api/v1/auth/register/phone/request',authRateLimit,async(req:Request,res:Response)=>{
    res.set('Cache-Control','no-store');
    const channel=req.body?.channel;
    if(channel!=='whatsapp'&&channel!=='sms')return res.status(400).json({error:'Escolha WhatsApp ou SMS.'});
    if(channel==='sms'?!isComteleConfigured():!isMetaCloudDirectConfigured()||!registrationTemplate())return res.status(503).json({error:'Este canal ainda não está disponível. Escolha outro canal ou tente mais tarde.'});
    try{return res.json(await registrationPhoneService(sb).issue(req.body?.phone,channel,resolveClientIp(req)||'unknown'));}catch(e){return fail(res,e);}
  });
  app.post('/api/v1/auth/register/phone/verify',authRateLimit,async(req:Request,res:Response)=>{
    res.set('Cache-Control','no-store');
    try{return res.json(await registrationPhoneService(sb).verify(req.body?.challengeId,req.body?.code));}catch(e){return fail(res,e);}
  });
}
export async function registrationSession(email:string,password:string){
  const url=getSupabaseServerUrl(),key=getSupabaseServerAnonKey();if(!url||!key)return null;
  const auth=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(10000)})}});
  const {data,error}=await auth.auth.signInWithPassword({email,password});
  return !error?data.session:null;
}
