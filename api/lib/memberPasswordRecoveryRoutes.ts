import {createHmac,randomInt,randomUUID} from 'node:crypto';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Express} from 'express';
import {memberPhoneIdentity} from '../../lib/memberPhone.js';
import {memberRegistrationSmsPhone} from '../../lib/memberRegistrationChannel.js';
import {hashMemberPassword,memberIdentifierMatches,validMemberPassword} from './memberAccessPassword.js';
import {sendMetaCloudTemplate} from './metaCloudSend.js';
import {buildForgotPasswordOtpComponents,resolveForgotPasswordTemplateName,resolveMetaTemplateLanguage} from './whatsappMetaCloud.js';
import {isComteleConfigured,sendComteleSms} from './comteleSms.js';
import {getSupabaseServerServiceKey} from './supabaseServerEnv.js';
import {sensitiveActionRateLimit} from './rateLimit.js';
import {resolveClientIp} from './clientIp.js';
import {logEvent} from './auditLog.js';

type Channel='whatsapp'|'sms';
type Sender=(phone:string,code:string,channel:Channel)=>Promise<unknown>;
const fail=(statusCode:number,message:string,retryAfter?:number)=>Object.assign(Error(message),{statusCode,retryAfter});
const invalid=()=>fail(400,'Código inválido, expirado ou já utilizado. Confira ou solicite outro código.');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const generic='Se este celular tiver um cadastro de membro, enviaremos um código de 6 dígitos. Se participar de mais de uma casa, peça um link de acesso à zeladoria.';
export const sendMemberRecoveryOtp:Sender=async(phone,code,channel)=>{
 if(channel==='sms'){
  if(!isComteleConfigured()||!memberRegistrationSmsPhone('+'+phone))throw fail(503,'SMS indisponível para este celular.');
  const sent=await sendComteleSms({phone,message:`AxeCloud: seu codigo para redefinir a senha e ${code}. Valido por 10 minutos. Nao compartilhe.`,tag:'member_password_recovery',custom:'member_password_recovery',signal:AbortSignal.timeout(20000)});
  if(!sent.success)throw fail(503,'Não foi possível enviar o SMS. Tente novamente.');
  return;
 }
 await sendMetaCloudTemplate(phone,resolveForgotPasswordTemplateName(),resolveMetaTemplateLanguage(),
  buildForgotPasswordOtpComponents('',code),{source:'member_password_recovery'},{sensitive:true});
};
export function memberPasswordRecoveryService(sb:SupabaseClient,send:Sender=sendMemberRecoveryOtp,secret?:string){
 const key=secret||getSupabaseServerServiceKey();
 if(!key||key.length<32)throw fail(503,'Recuperação temporariamente indisponível.');
 const hash=(id:string,memberId:string,phone:string,code:string)=>createHmac('sha256',key).update(`member-password-recovery:${id}:${memberId}:${phone}:${code}`).digest('hex');
 return {
  async request(rawPhone:unknown,channel:Channel,ip:string){
   const phone=memberPhoneIdentity(rawPhone);
   if(!phone)throw fail(400,'Informe o celular cadastrado na sua casa, com DDD ou +DDI.');
   if(!['whatsapp','sms'].includes(channel))throw fail(400,'Escolha WhatsApp ou SMS.');
   if(channel==='sms'&&!memberRegistrationSmsPhone(rawPhone))throw fail(400,'SMS disponível para celulares brasileiros com DDD.');
   const id=randomUUID();
   const result={success:true,challengeId:id,message:generic,retryAfter:60};
   const found=await sb.rpc('find_members_for_password_login',{p_identifier:'+'+phone});
   if(found.error)throw fail(503,'Não foi possível consultar o cadastro. Tente novamente.');
   if(!Array.isArray(found.data)||found.data.length>20)return result;
   const matches=(found.data||[]).filter((m:any)=>memberIdentifierMatches(m,'+'+phone));
   // Never choose an arbitrary house or reset several profiles sharing a phone.
   if(matches.length!==1)return result;
   const member=matches[0];
   const code=String(randomInt(0,1_000_000)).padStart(6,'0');
   const issued=await sb.rpc('member_password_recovery_issue',{p_id:id,p_member:member.id,p_phone:phone,
    p_code_hash:hash(id,member.id,phone,code),p_ip_hash:createHmac('sha256',key).update(`member-recovery-ip:${ip}`).digest('hex')});
   if(issued.error)throw fail(503,'Não foi possível solicitar o código. Tente novamente.');
   if(issued.data?.code==='rate_limit')throw fail(429,'Aguarde antes de solicitar outro código.',issued.data.retryAfter||60);
   if(!issued.data?.ok)return result;
   try{
    await send(phone,code,channel);
    const saved=await sb.from('member_password_recovery').update({sent_at:new Date().toISOString()}).eq('id',id);
    if(saved.error)throw saved.error;
   }catch{
    await sb.from('member_password_recovery').update({expires_at:new Date(0).toISOString(),sent_at:null}).eq('id',id);
    throw fail(503,`Não foi possível enviar por ${channel==='sms'?'SMS':'WhatsApp'}. Tente outro canal ou peça um link à zeladoria.`);
   }
   return result;
  },
  async complete(body:any){
   const {challengeId,code,newPassword,confirmPassword}=body||{};
   if(!uuid.test(String(challengeId))||!/^\d{6}$/.test(String(code)))throw invalid();
   if(!validMemberPassword(newPassword))throw fail(400,'Use de 8 a 128 caracteres, com maiúscula, minúscula, número e símbolo, sem espaços.');
   if(newPassword!==confirmPassword)throw fail(400,'A confirmação da nova senha não confere.');
   const found=await sb.from('member_password_recovery').select('member_id,phone').eq('id',challengeId).maybeSingle();
   if(found.error)throw fail(503,'Não foi possível confirmar o código. Tente novamente.');
   if(!found.data)throw invalid();
   const committed=await sb.rpc('member_password_recovery_complete',{p_id:challengeId,
    p_code_hash:hash(challengeId,found.data.member_id,found.data.phone,String(code)),p_password_hash:await hashMemberPassword(newPassword)});
   if(committed.error)throw fail(503,'Não foi possível redefinir a senha. Tente novamente.');
   if(!committed.data?.ok)throw invalid();
   return committed.data;
  },
 };
}
export function registerMemberPasswordRecoveryRoutes(app:Express,sb:SupabaseClient,send?:Sender){
 for(const action of ['request','confirm'] as const)app.post(`/api/v1/filho/password-recovery/${action}`,sensitiveActionRateLimit,async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  try{
   const service=memberPasswordRecoveryService(sb,send);
   if(action==='request')return res.json(await service.request(req.body?.whatsapp,req.body?.channel||'whatsapp',resolveClientIp(req)||'unknown'));
   const member=await service.complete(req.body);
   void logEvent(sb,{eventType:'filho.password.reset_completed',userId:member.userId,targetType:'filho',targetId:member.memberId,
    tenantId:member.tenantId,description:'Membro recuperou a senha por código de verificação.',req});
   return res.json({success:true});
  }catch(error){
   const e=error as {statusCode?:number;message?:string;retryAfter?:number};
   if(e.retryAfter)res.setHeader('Retry-After',String(e.retryAfter));
   return res.status(e.statusCode||503).json({error:e.statusCode?e.message:'Recuperação indisponível. Tente novamente em instantes.'});
  }
 });
}
