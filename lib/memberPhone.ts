import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { normalizeBrazilPhone, formatBrazilPhone } from './brazilPhone.js';

/** Foreign numbers retain '+' in storage so an 11-digit DDI cannot become a Brazilian DDD. */
export function hasInternationalPrefix(raw: unknown): boolean {
  return /^(?:\+|00)/.test(String(raw ?? '').trim());
}

export function internationalPhone(raw: unknown): string | null {
  let value = String(raw ?? '').trim();
  if (!hasInternationalPrefix(value) || !/^(?:\+|00)[\d\s().-]+$/.test(value)) return null;
  if (value.startsWith('00')) value = '+' + value.slice(2);
  try {
    const phone = parsePhoneNumberFromString(value, { extract: false });
    return phone && !phone.ext && phone.isValid() && /^\+[1-9]\d{6,14}$/.test(phone.number) ? phone.number : null;
  } catch { return null; }
}

export function normalizeMemberPhone(raw: unknown): string | null {
  const value = String(raw ?? '').trim();
  if (!/^[\d+\s().-]+$/.test(value)) return null;
  if (hasInternationalPrefix(value)) {
    const phone = internationalPhone(value);
    if (!phone) return null;
    return phone.startsWith('+55') ? normalizeBrazilPhone(phone) : phone;
  }
  return normalizeBrazilPhone(value);
}

export function memberPhoneIdentity(raw: unknown): string | null {
  const normalized = normalizeMemberPhone(raw);
  return normalized ? normalized.startsWith('+') ? normalized.slice(1) : '55' + normalized : null;
}

export function formatMemberPhone(raw: unknown): string {
  const value = String(raw ?? '').trim();
  const phone = normalizeMemberPhone(value);
  if (!phone) return value;
  return phone.startsWith('+') ? parsePhoneNumberFromString(phone)!.formatInternational() : formatBrazilPhone(phone);
}

export function maskMemberPhoneInput(raw: string): string {
  // Keep the prefix and every digit while typing/pasting an international number.
  if (hasInternationalPrefix(raw)) return raw.replace(/[^\d+\s().-]/g, '').slice(0, 32);
  return raw.replace(/[^\d\s().-]/g, '').slice(0, 25);
}
