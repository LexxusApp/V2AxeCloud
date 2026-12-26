import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import * as Flags from 'country-flag-icons/react/3x2';
import { getCountryCallingCode, type CountryCode } from 'libphonenumber-js/max';
import { hasInternationalPrefix } from '../../lib/memberPhone';
import { composeCountryPhone, countryPhonePlaceholder, formatCountryNational, phoneCountries, splitCountryPhone } from '../../lib/memberPhoneInput';
import './memberPhoneInput.css';

type Props = { value: string; onChange: (value: string) => void; required?: boolean; disabled?: boolean; label?: string };

export default function MemberPhoneInput({ value, onChange, required, disabled, label = 'Telefone / WhatsApp' }: Props) {
  const id = useId(), initial = splitCountryPhone(value);
  const [country, setCountry] = useState<CountryCode>(initial.country);
  const [national, setNational] = useState(initial.national);
  const emitted = useRef(value);
  useEffect(() => {
    if (value === emitted.current) return;
    emitted.current = value;
    const next = splitCountryPhone(value); setCountry(next.country); setNational(next.national);
  }, [value]);
  const emit = (nextCountry: CountryCode, nextNational: string) => {
    const next = composeCountryPhone(nextCountry, nextNational); emitted.current = next; onChange(next);
  };
  const changeNumber = (raw: string) => {
    if (hasInternationalPrefix(raw)) {
      const next = splitCountryPhone(raw); setCountry(next.country); setNational(next.national); emit(next.country, next.national);
    } else { setNational(raw); emit(country, raw); }
  };
  const name = phoneCountries.find(item => item.code === country)!.name;
  const Flag = Flags[country];
  return <div className="member-phone-field">
    <label htmlFor={id} className="member-phone-label">{label}{required ? ' *' : ''}</label>
    <div className="member-phone-controls">
      <div className="member-phone-country" title={`${name} (+${getCountryCallingCode(country)})`}>
        <span className="member-phone-country-display" aria-hidden="true">{Flag ? <Flag className="member-phone-flag" /> : <span>{country}</span>}<span>+{getCountryCallingCode(country)}</span><ChevronDown size={13} /></span>
        <select aria-label="País do WhatsApp" value={country} disabled={disabled} onChange={event => {
          const next = event.target.value as CountryCode; setCountry(next); emit(next, national);
        }}>
          {phoneCountries.map(item => <option key={item.code} value={item.code}>{item.name} (+{item.callingCode})</option>)}
        </select>
      </div>
      <input id={id} aria-describedby={id+'-hint'} type="tel" inputMode="tel" autoComplete="tel-national" required={required} disabled={disabled} maxLength={32} value={national}
        onChange={event => changeNumber(event.target.value)} onBlur={() => setNational(formatCountryNational(country, national))}
        placeholder={countryPhonePlaceholder(country)}
        onPaste={event => { const pasted = event.clipboardData.getData('text'); if (hasInternationalPrefix(pasted)) { event.preventDefault(); changeNumber(pasted); } }} />
    </div>
    <p id={id+'-hint'} className="member-phone-hint">{country === 'BR' ? 'Informe o DDD e o número. O +55 do Brasil já está selecionado.' : `Informe o número de ${name}, sem repetir o +${getCountryCallingCode(country)}.`}</p>
  </div>;
}
