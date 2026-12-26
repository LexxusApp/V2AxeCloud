import { createHash, createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Request, Response } from 'express';
import { normalizeBrazilMsisdn } from './welcomeMessage.js';
import { sendMetaCloudTemplate } from './metaCloudSend.js';
import { buildForgotPasswordOtpComponents, resolveForgotPasswordTemplateName, resolveMetaTemplateLanguage } from './whatsappMetaCloud.js';
import { CARE_OTP_TTL_MS, CARE_PILOT_TENANT, CARE_SESSION_TTL_MS, normalizeCarePhone } from '../../lib/care.js';

export const CARE_PORTAL_SESSION_COOKIE = 'axe_care_portal';
export type CarePortalIdentity = { id: string; name: string; phone: string; email?: string | null };
export type CarePortalSession = { token: string; personId: string; phone: string; expiresAt: string };
export type CareOtpDependencies = {
  now?: () => number;
  code?: () => string;
  token?: () => string;
  sendOtp?: (phone: string, code: string, tenantId: string) => Promise<unknown>;
};

function otpSecret(): string {
  const secret = String(process.env.CARE_OTP_HMAC_SECRET || process.env.WA_META_APP_SECRET || process.env.META_APP_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (secret.length < 32) throw new Error('A chave do servidor para o portal está indisponível.');
  return secret;
}

export function hashCareOtp(tenantId: string, phone: string, code: string, secret = otpSecret()): string {
  return createHmac('sha256', secret).update(`care:${tenantId}:${phone}:${code}`).digest('hex');
}

export function hashCareSession(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function normalizeCareOtpPhone(value: unknown): string | null {
  const normalized = normalizeCarePhone(value);
  if (!normalized) return null;
  const brazil = normalizeBrazilMsisdn(normalized);
  return brazil ? `+${brazil}` : null;
}

export function carePortalCookieName(tenantId: string): string {
  return `${CARE_PORTAL_SESSION_COOKIE}_${tenantId}`;
}

export function carePortalCookiePath(tenantId: string): string {
  return `/api/v1/portal-consulente/${tenantId}`;
}

export function readCarePortalCookie(req: Pick<Request, 'headers'>, tenantId: string): string | null {
  const target = carePortalCookieName(tenantId);
  const header = String(req.headers.cookie || '');
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== target) continue;
    const value = part.slice(separator + 1).trim();
    return /^[A-Za-z0-9_-]{40,100}$/.test(value) ? value : null;
  }
  return null;
}

export function setCarePortalCookie(res: Pick<Response, 'append'>, tenantId: string, token: string, maxAgeMs = CARE_SESSION_TTL_MS): void {
  const value = `${carePortalCookieName(tenantId)}=${token}; Path=${carePortalCookiePath(tenantId)}; Max-Age=${Math.floor(maxAgeMs / 1000)}; HttpOnly; Secure; SameSite=Lax`;
  res.append('Set-Cookie', value);
}

export function clearCarePortalCookie(res: Pick<Response, 'append'>, tenantId: string): void {
  res.append('Set-Cookie', `${carePortalCookieName(tenantId)}=; Path=${carePortalCookiePath(tenantId)}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
}

export async function sendCareOtpViaMeta(phoneE164: string, code: string, tenantId: string): Promise<void> {
  const phone = normalizeCareOtpPhone(phoneE164);
  if (!phone || !/^\d{6}$/.test(code)) throw new Error('Destinatário ou código inválido.');
  const template = String(process.env.WA_META_TEMPLATE_CARE_CONSULENTE || process.env.WA_META_TEMPLATE_FORGOT_PASSWORD || resolveForgotPasswordTemplateName()).trim();
  await sendMetaCloudTemplate(
    phone,
    template,
    resolveMetaTemplateLanguage(),
    buildForgotPasswordOtpComponents('', code),
    { tenantId, source: 'care_consulente_otp', metadata: { reason: 'portal_auth' } },
    { sensitive: true },
  );
}

export async function requestCareOtp(
  sb: SupabaseClient,
  tenantId: string,
  rawPhone: unknown,
  ipHash: string,
  deps: CareOtpDependencies = {},
): Promise<{ eligible: boolean }> {
  if (tenantId !== CARE_PILOT_TENANT) return { eligible: false };
  const phone = normalizeCareOtpPhone(rawPhone);
  if (!phone || !/^[0-9a-f]{64}$/i.test(ipHash)) return { eligible: false };
  const now = deps.now?.() ?? Date.now();
  const code = deps.code?.() ?? String(randomInt(0, 1_000_000)).padStart(6, '0');
  if (!/^\d{6}$/.test(code)) throw new Error('Código de autenticação inválido.');
  const { data, error } = await sb.rpc('care_otp_issue', {
    p_tenant: tenantId,
    p_phone: phone,
    p_code_hash: hashCareOtp(tenantId, phone, code),
    p_expires: new Date(now + CARE_OTP_TTL_MS).toISOString(),
    p_ip_hash: ipHash,
  });
  if (error) throw error;
  const eligible = data === true;
  if (!eligible) return { eligible: false };
  try {
    await (deps.sendOtp || sendCareOtpViaMeta)(phone, code, tenantId);
  } catch {
    await sb.from('care_otp').delete().eq('tenant_id', tenantId).eq('phone', phone).eq('code_hash',hashCareOtp(tenantId,phone,code));
    throw new Error('Não foi possível enviar o código por WhatsApp. Tente novamente em instantes.');
  }
  return { eligible: true };
}

export async function consumeCareOtp(
  sb: SupabaseClient,
  tenantId: string,
  rawPhone: unknown,
  rawCode: unknown,
  deps: CareOtpDependencies = {},
  name?: string,
): Promise<CarePortalSession | null> {
  if (tenantId !== CARE_PILOT_TENANT) return null;
  const phone = normalizeCareOtpPhone(rawPhone);
  const code = String(rawCode || '').trim();
  if (!phone || !/^\d{6}$/.test(code)) return null;
  const { data: personId, error } = await sb.rpc('care_otp_consume', {
    p_tenant: tenantId,
    p_phone: phone,
    p_code_hash: hashCareOtp(tenantId, phone, code),
    p_name: typeof name === 'string' ? name.trim().slice(0,160) : null,
  });
  if (error) throw error;
  if (typeof personId !== 'string' || !/^[0-9a-f-]{36}$/i.test(personId)) return null;
  const token = deps.token?.() ?? randomBytes(36).toString('base64url');
  const now = deps.now?.() ?? Date.now();
  const expiresAt = new Date(now + CARE_SESSION_TTL_MS).toISOString();
  const { error: sessionError } = await sb.from('care_sessions').insert({
    id: randomUUID(),
    tenant_id: tenantId,
    person_id: personId,
    phone,
    token_hash: hashCareSession(token),
    expires_at: expiresAt,
  });
  if (sessionError) throw sessionError;
  return { token, personId, phone, expiresAt };
}

export async function resolveCarePortalSession(sb: SupabaseClient, req: Pick<Request, 'headers'>, tenantId: string, now = Date.now()): Promise<{ session: CarePortalSession; identity: CarePortalIdentity } | null> {
  if (tenantId !== CARE_PILOT_TENANT) return null;
  const token = readCarePortalCookie(req, tenantId);
  if (!token) return null;
  const {data:settings,error:settingsError}=await sb.from('care_settings').select('enabled').eq('tenant_id',tenantId).maybeSingle();
  if(settingsError)throw settingsError;
  const {data:house,error:houseError}=await sb.from('perfil_lider').select('id,is_blocked,deleted_at').eq('id',tenantId).maybeSingle();
  if(houseError)throw houseError;
  if(!settings?.enabled||!house||house.is_blocked||house.deleted_at)return null;
  const tokenHash = hashCareSession(token);
  const { data: session, error } = await sb.from('care_sessions')
    .select('id,tenant_id,person_id,phone,expires_at,revoked_at')
    .eq('tenant_id', tenantId).eq('token_hash', tokenHash).is('revoked_at', null)
    .gt('expires_at', new Date(now).toISOString()).maybeSingle();
  if (error) throw error;
  if (!session?.person_id || !session?.phone) return null;
  const { data: identity, error: identityError } = await sb.from('care_identities')
    .select('person_id,phone,active,verified_at').eq('tenant_id', tenantId)
    .eq('person_id', session.person_id).eq('phone', session.phone).eq('active', true).not('verified_at', 'is', null).maybeSingle();
  if (identityError) throw identityError;
  if (!identity) return null;
  const { data: person, error: personError } = await sb.from('care_people')
    .select('id,name,phone,email,active').eq('tenant_id', tenantId).eq('id', session.person_id).eq('active', true).maybeSingle();
  if (personError) throw personError;
  if (!person) return null;
  return {
    session: { token, personId: String(session.person_id), phone: String(session.phone), expiresAt: String(session.expires_at) },
    identity: { id: String(person.id), name: String(person.name), phone: String(session.phone), email: person.email || null },
  };
}

export async function revokeCarePortalSession(sb: SupabaseClient, req: Pick<Request, 'headers'>, tenantId: string, now = new Date().toISOString()): Promise<void> {
  if (tenantId !== CARE_PILOT_TENANT) return;
  const token = readCarePortalCookie(req, tenantId);
  if (!token) return;
  const { error } = await sb.from('care_sessions').update({ revoked_at: now })
    .eq('tenant_id', tenantId).eq('token_hash', hashCareSession(token)).is('revoked_at', null);
  if (error) throw error;
}

