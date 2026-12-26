import {memberPhoneIdentity} from './memberPhone.js';
export type MemberRegistrationChannel = 'whatsapp' | 'sms';
/** The current SMS provider supports Brazilian mobile numbers. */
export function memberRegistrationSmsPhone(raw: unknown): string | null {
  const phone = memberPhoneIdentity(raw);
  return phone && /^55[1-9]{2}9\d{8}$/.test(phone) ? phone : null;
}
