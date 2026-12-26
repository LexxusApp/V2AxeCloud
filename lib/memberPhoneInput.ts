import { getCountries, getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';
import { hasInternationalPrefix } from './memberPhone.js';
import { normalizeBrazilPhone } from './brazilPhone.js';

const countryNames = new Intl.DisplayNames(['pt-BR'], { type: 'region' });
const preferred: CountryCode[] = ['BR', 'ES', 'PT', 'US', 'GB', 'FR'];
export const phoneCountries = getCountries().map(code => ({
  code, name: countryNames.of(code) || code, callingCode: getCountryCallingCode(code),
})).sort((a, b) => {
  const ai = preferred.indexOf(a.code), bi = preferred.indexOf(b.code);
  return ai >= 0 || bi >= 0 ? (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi) : a.name.localeCompare(b.name, 'pt-BR');
});

export function splitCountryPhone(value: string): { country: CountryCode; national: string } {
  const raw = String(value || '').trim();
  if (!hasInternationalPrefix(raw)) return { country: 'BR', national: normalizeBrazilPhone(raw) || raw };
  const international = raw.startsWith('00') ? '+' + raw.slice(2) : raw;
  const phone = parsePhoneNumberFromString(international, { extract: false });
  if (phone?.country) return { country: phone.country, national: String(phone.nationalNumber) };
  const digits = international.replace(/\D/g, '');
  const match = phoneCountries.find(country => digits.startsWith(country.callingCode));
  return match ? { country: match.code, national: digits.slice(match.callingCode.length) } : { country: 'BR', national: raw };
}

/** Country is chosen separately. National 55 never becomes a Brazilian country code. */
export function composeCountryPhone(country: CountryCode, national: string): string {
  const raw = String(national || '').trim();
  if (!raw) return '';
  if (hasInternationalPrefix(raw)) return raw;
  if (country === 'BR') return normalizeBrazilPhone(raw) || raw;
  if (!/^[\d\s().-]+$/.test(raw)) return raw;
  const phone = parsePhoneNumberFromString(raw, { defaultCountry: country, extract: false });
  if (phone?.isValid() && phone.countryCallingCode === getCountryCallingCode(country)) return phone.number;
  return '+' + getCountryCallingCode(country) + raw.replace(/\D/g, '');
}

export function formatCountryNational(country: CountryCode, national: string): string {
  const value = composeCountryPhone(country, national);
  const phone = parsePhoneNumberFromString(value, { defaultCountry: country, extract: false });
  return phone?.isValid() ? phone.formatNational() : national;
}

export function countryPhonePlaceholder(country: CountryCode): string {
  return ({BR:'(11) 98765-4321',ES:'612 345 678',PT:'912 345 678',US:'(202) 555-0123',GB:'07911 123456',FR:'06 12 34 56 78'} as Partial<Record<CountryCode,string>>)[country] || 'Número de telefone';
}
