import {memberPhoneIdentity} from './memberPhone.js';
import {memberSelfRegistrationEnabled} from './memberSelfRegistration.js';

export const MEMBER_REGISTRATION_CAMPAIGN = 'member-self-registration-general-20261207';
export function activeRegistrationHouse(profile: any, subscription: any, now = Date.now()): boolean {
  if (!profile || !memberSelfRegistrationEnabled(profile.id) || !String(profile.nome_terreiro || '').trim()
    || profile.deleted_at || profile.is_blocked === true || profile.role === 'filho'
    || (profile.tenant_id && profile.tenant_id !== profile.id)
    || !subscription || subscription.id !== profile.id || subscription.status !== 'active') return false;
  const plan = String(subscription.plan || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
  if (['vita','plano vita','cortesia','vitalicio'].includes(plan) || !subscription.expires_at) return true;
  return Number.isFinite(Date.parse(subscription.expires_at)) && Date.parse(subscription.expires_at) > now;
}
export function registrationOwnerPhone(profile: any, authUser?: any): string | null {
  // Only the owner/house contact. Historical WhatsApp logs can belong to a member.
  for (const value of [profile?.whatsapp, profile?.telefone, profile?.whatsapp_publico,
    authUser?.user_metadata?.whatsapp, authUser?.user_metadata?.telefone, authUser?.phone]) {
    const phone = memberPhoneIdentity(value);
    if (phone) return phone;
  }
  return null;
}
export const registrationAnnouncementKey = (phone: string) => `${MEMBER_REGISTRATION_CAMPAIGN}:${phone}`;
