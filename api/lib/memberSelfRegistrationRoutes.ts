import {createHmac, randomBytes, randomInt, randomUUID} from 'node:crypto';
import type {Express, Response} from 'express';
import type {SupabaseClient} from '@supabase/supabase-js';
import {memberSelfRegistrationEnabled} from '../../lib/memberSelfRegistration.js';
import {memberPhoneIdentity} from '../../lib/memberPhone.js';
import {hashMemberPassword, validMemberPassword} from './memberAccessPassword.js';
import {requireApiUser} from './routeAuthHelpers.js';
import {readActiveDelegation} from './delegatedAccess.js';
import {grantAllows} from '../../lib/delegatedPolicy.js';
import {createRateLimit, sensitiveActionRateLimit} from './rateLimit.js';
import {resolveClientIp} from './clientIp.js';
import {getSupabaseServerServiceKey} from './supabaseServerEnv.js';
import {sendMetaCloudTemplate} from './metaCloudSend.js';
import {isComteleConfigured, sendComteleSms} from './comteleSms.js';
import {memberRegistrationSmsPhone, type MemberRegistrationChannel} from '../../lib/memberRegistrationChannel.js';
import {buildForgotPasswordOtpComponents, resolveForgotPasswordTemplateName, resolveMetaTemplateLanguage} from './whatsappMetaCloud.js';
import {notifyMemberSelfRegistrationWhatsApp} from './memberSelfRegistrationWhatsApp.js';

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const problem = (statusCode: number, message: string, code = 'invalid', retryAfter?: number) => Object.assign(Error(message), {statusCode, code, retryAfter});
const unavailable = () => problem(404, 'Este link de cadastro não está disponível.', 'unavailable');
const readLimit = createRateLimit({windowMs:15*60*1000,max:300,keyPrefix:'member-registration-read',message:{error:'Muitas consultas. Aguarde alguns minutos.'}});
const writeLimit = createRateLimit({windowMs:15*60*1000,max:120,keyPrefix:'member-registration-write',message:{error:'Muitas tentativas. Aguarde alguns minutos.'}});
type Sender = (phone: string, code: string, tenantId: string, channel: MemberRegistrationChannel) => Promise<unknown>;
export async function sendMemberRegistrationOtp(phone: string, code: string, tenantId: string, channel: MemberRegistrationChannel = 'whatsapp') {
  if(channel === 'sms') {
    if(!isComteleConfigured() || !memberRegistrationSmsPhone('+'+phone)) throw problem(503,'SMS indisponível para este número.');
    const sent = await sendComteleSms({phone, message:`AxeCloud: seu codigo de cadastro e ${code}. Valido por 10 minutos. Nao compartilhe.`,
      tag:'member_registration_otp',custom:'member_registration_phone',signal:AbortSignal.timeout(20000)});
    if(!sent.success) throw problem(503,'Não foi possível enviar o SMS. Tente novamente em instantes.');
    return {requestId:sent.requestId};
  }
  const template = String(process.env.WA_META_TEMPLATE_MEMBER_REGISTRATION || process.env.WA_META_TEMPLATE_REGISTER_PHONE || resolveForgotPasswordTemplateName()).trim();
  return sendMetaCloudTemplate(phone, template, resolveMetaTemplateLanguage(), buildForgotPasswordOtpComponents('', code),
    {tenantId, source:'member_registration_otp'}, {sensitive:true});
}
function defaultSecret() {
  const value = String(process.env.MEMBER_REGISTRATION_OTP_SECRET || getSupabaseServerServiceKey() || '');
  if (value.length < 32) throw problem(503, 'Confirmação temporariamente indisponível.');
  return value;
}
export function memberRegistrationService(sb: SupabaseClient, send: Sender = sendMemberRegistrationOtp, key = defaultSecret()) {
  const codeHash = (token: string, id: string, phone: string, code: string) => createHmac('sha256', key).update(`member-register:${token}:${id}:${phone}:${code}`).digest('hex');
  async function invitation(token: unknown) {
    if (!tokenPattern.test(String(token || ''))) throw unavailable();
    const {data: link, error} = await sb.from('member_registration_links').select('id,tenant_id,enabled').eq('token', String(token)).maybeSingle();
    if (error) throw problem(503, 'Não foi possível consultar o convite. Tente novamente.');
    if (!link?.enabled || !memberSelfRegistrationEnabled(link.tenant_id)) throw unavailable();
    const house = await sb.from('perfil_lider').select('nome_terreiro,is_blocked,deleted_at').eq('id', link.tenant_id).maybeSingle();
    if (house.error) throw problem(503, 'Não foi possível consultar a casa. Tente novamente.');
    if (!house.data || house.data.is_blocked || house.data.deleted_at) throw unavailable();
    return {...link, name: house.data.nome_terreiro || 'Seu terreiro'};
  }
  function resultError(result: any): never {
    if (result?.code === 'unavailable') throw unavailable();
    if (result?.code === 'rate_limit') throw problem(429, 'Aguarde antes de solicitar outro código.', 'rate_limit', Number(result.retryAfter) || 60);
    if (result?.code === 'already_registered') throw problem(409, 'Este WhatsApp já tem cadastro nesta casa. Entre com sua senha ou procure a secretaria.', 'already_registered');
    throw problem(400, 'Código inválido, expirado ou sem tentativas. Confira ou solicite um novo código.', 'invalid_code');
  }
  return {
    invitation,
    async issue(token: string, rawPhone: unknown, ip: string, channel: MemberRegistrationChannel = 'whatsapp') {
      const link = await invitation(token);
      if(channel !== 'whatsapp' && channel !== 'sms') throw problem(400,'Escolha WhatsApp ou SMS.');
      const phone = memberPhoneIdentity(rawPhone);
      if (!phone || !/^[1-9]\d{6,14}$/.test(phone)) throw problem(400, 'Informe um WhatsApp válido com DDD ou +DDI.');
      if(channel === 'sms' && !memberRegistrationSmsPhone(rawPhone)) throw problem(400,'Para receber SMS, informe um celular brasileiro válido com DDD.');
      if(channel === 'sms' && send === sendMemberRegistrationOtp && !isComteleConfigured()) throw problem(503,'O envio por SMS está temporariamente indisponível.');
      const id = randomUUID(), code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const issued = await sb.rpc('member_registration_issue', {p_id:id, p_token:token, p_phone:phone,
        p_code_hash:codeHash(token,id,phone,code), p_ip_hash:createHmac('sha256',key).update(`member-register-ip:${ip}`).digest('hex'),p_channel:channel});
      if (issued.error) throw problem(503, 'Não foi possível solicitar o código. Tente novamente.');
      if (!issued.data?.ok) resultError(issued.data);
      try {
        const delivery = await send(phone, code, link.tenant_id, channel) as {requestId?:string} | undefined;
        const providerRequestId = channel === 'sms' && typeof delivery?.requestId === 'string' ? delivery.requestId.slice(0,240) : null;
        const saved = await sb.from('member_registration_challenges').update({sent_at:new Date().toISOString(),provider_request_id:providerRequestId}).eq('id',id);
        if (saved.error) throw saved.error;
      } catch {
        await sb.from('member_registration_challenges').update({expires_at:new Date(0).toISOString(),sent_at:null}).eq('id',id);
        throw problem(503, `Não foi possível enviar o código por ${channel === 'sms' ? 'SMS' : 'WhatsApp'}. Confira o número e tente novamente.`);
      }
      return {challengeId:id, channel, expiresAt:issued.data.expiresAt, retryAfter:60};
    },
    async complete(token: string, body: any) {
      const link = await invitation(token);
      const {challengeId, code, password, confirmPassword} = body || {};
      const name = typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
      if (name.length < 3 || name.length > 120) throw problem(400, 'Informe seu nome, de 3 a 120 caracteres.');
      if (!validMemberPassword(password) || password !== confirmPassword) throw problem(400, 'Confira a senha e sua confirmação. Use de 8 a 128 caracteres, com maiúscula, minúscula, número e símbolo, sem espaços.');
      if (!uuidPattern.test(String(challengeId)) || !/^\d{6}$/.test(String(code))) throw problem(400, 'Digite o código de 6 dígitos recebido.');
      const challenge = await sb.from('member_registration_challenges').select('phone').eq('id',challengeId).eq('link_id',link.id).maybeSingle();
      if (challenge.error) throw problem(503, 'Não foi possível confirmar o código. Tente novamente.');
      if (!challenge.data) resultError(null);
      const result = await sb.rpc('member_registration_complete', {p_token:token,p_challenge:challengeId,
        p_code_hash:codeHash(token,challengeId,challenge.data.phone,String(code)),p_name:name,p_password_hash:await hashMemberPassword(password)});
      if (result.error) throw problem(503, 'Não foi possível concluir o cadastro. Se já concluiu, entre com seu WhatsApp e senha.');
      if (!result.data?.ok) resultError(result.data);
      return {success:true,memberId:result.data.memberId,tenantId:result.data.tenantId};
    },
  };
}
function fail(res: Response, error: unknown) {
  const e = error as {statusCode?: number; message?: string; code?: string; retryAfter?:number};
  if (e.retryAfter) res.setHeader('Retry-After',String(e.retryAfter));
  return res.status(e.statusCode || 503).json({error:e.statusCode ? e.message : 'Não foi possível concluir. Tente novamente.',code:e.code});
}
export function registerMemberSelfRegistrationRoutes(app: Express, sb: SupabaseClient, send?: Sender, notify = notifyMemberSelfRegistrationWhatsApp) {
  app.post('/api/v1/members/self-registration/link', sensitiveActionRateLimit, async(req,res) => {
    res.set('Cache-Control','private, no-store');
    const user = await requireApiUser(sb,req,res);
    if (!user) return;
    try {
      const tenantId=String(req.body?.tenantId||user.id).trim().toLowerCase();
      if(!memberSelfRegistrationEnabled(tenantId))throw problem(403,'Terreiro não autorizado.');
      if(tenantId!==user.id){
        const delegation=await readActiveDelegation(sb,user.id,tenantId);
        if(!delegation||!grantAllows(delegation.permissoes,'members','gerenciar'))throw problem(403,'Apenas o titular ou quem gerencia os membros pode compartilhar o convite.');
      }
      const house = await sb.from('perfil_lider').select('id,tenant_id,role,is_blocked,deleted_at').eq('id',tenantId).maybeSingle();
      if (house.error || !house.data
        || (house.data.tenant_id && house.data.tenant_id !== tenantId)
        || house.data.role === 'filho' || house.data.is_blocked || house.data.deleted_at) throw problem(403,'O convite desta casa não está disponível.');
      const saved = await sb.from('member_registration_links').upsert({tenant_id:tenantId,token:randomBytes(32).toString('base64url')},{onConflict:'tenant_id',ignoreDuplicates:true});
      if (saved.error) throw saved.error;
      const row = await sb.from('member_registration_links').select('token,enabled').eq('tenant_id',tenantId).single();
      if (row.error || !row.data?.enabled) throw unavailable();
      return res.json({url:`https://axecloud.com.br/entrar?cadastro-membro=${row.data.token}`});
    } catch(error) { return fail(res,error); }
  });
  const base = '/api/v1/members/self-registration/:token';
  app.get(base, readLimit, async(req,res) => {
    res.set('Cache-Control','no-store');
    try {const link = await memberRegistrationService(sb,send).invitation(req.params.token);return res.json({houseName:link.name,channels:{whatsapp:true,sms:isComteleConfigured()}});} catch(error) {return fail(res,error);}
  });
  app.post(`${base}/request`, writeLimit, async(req,res) => {
    res.set('Cache-Control','no-store');
    try {return res.json(await memberRegistrationService(sb,send).issue(req.params.token,req.body?.phone,resolveClientIp(req)||'unknown',req.body?.channel ?? 'whatsapp'));} catch(error) {return fail(res,error);}
  });
  app.post(`${base}/complete`, writeLimit, async(req,res) => {
    res.set('Cache-Control','no-store');
    try {
      const result=await memberRegistrationService(sb,send).complete(req.params.token,req.body);
      res.json(result);
      // Respond before contacting WhatsApp. Delivery failures cannot undo or block registration.
      void Promise.resolve().then(()=>notify(sb,result.tenantId,result.memberId)).catch(()=>{
        console.warn('[member-self-registration] Aviso ao zelador não confirmado; confira o histórico de envios.',{tenantId:result.tenantId,memberId:result.memberId});
      });
      return res;
    } catch(error) {return fail(res,error);}
  });
}
