import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Save} from 'lucide-react';
import {ErrorBox} from './ui';

const addressFields = {
  street: 'Rua', number: 'Número', complement: 'Complemento', district: 'Bairro',
  city: 'Cidade', state: 'UF', cep: 'CEP',
} as const;
type Address = Record<keyof typeof addressFields, string>;
type Feedback = {message: string; error?: boolean};
const addressKeys = Object.keys(addressFields) as (keyof Address)[];
const emptyAddress: Address = {street:'',number:'',complement:'',district:'',city:'',state:'',cep:''};
const emptyLocation = {street:'',district:'',city:'',state:''};

const formatCep = (value: string) => value.replace(/\D/g,'').slice(0,8).replace(/^(\d{5})(\d)/,'$1-$2');

function formatAddress(address: Address) {
  return addressKeys.flatMap(key => {
    const value = address[key].trim();
    return value ? [`${addressFields[key]}: ${value}`] : [];
  }).join('\n');
}

function readAddress(saved: string) {
  const lines = saved.trim().split('\n');
  const address = {...emptyAddress};
  for (const key of addressKeys) {
    const prefix = `${addressFields[key]}: `;
    const line = lines.find(line => line.startsWith(prefix));
    if (line) address[key] = line.slice(prefix.length);
  }
  // Older entries are free text. Only split entries that match this form's saved format.
  return formatAddress(address) === saved.trim() ? address : null;
}

export function ProfileAddress({saved,busy,feedback,onEdit,onSave}: {
  saved: string;
  busy: boolean;
  feedback: Feedback | null;
  onEdit: () => void;
  onSave: (event: FormEvent, address: string) => void;
}) {
  const [address,setAddress] = useState(() => readAddress(saved) ?? {...emptyAddress});
  const [legacy,setLegacy] = useState<string|null>(() => readAddress(saved) ? null : saved);
  const [lookup,setLookup] = useState<{state:'loading'|'success'|'error';message:string} | null>(null);
  const request = useRef<AbortController|null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const draft = legacy?.trim() ?? formatAddress(address);
  const needsStreetAndNumber = Boolean(draft);

  function edit(key: keyof Address, value: string) {
    onEdit();
    setAddress(previous => ({...previous,[key]:value}));
  }

  async function lookupCep(cep: string) {
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setLookup({state:'loading',message:'Consultando CEP…'});
    try {
      const response = await fetch(`/api/v1/public/cep/${cep.replace(/\D/g,'')}`,{signal:controller.signal});
      const data = await response.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (!response.ok) throw new Error(data.error || 'Não foi possível consultar o CEP.');
      const location = {
        street:String(data.logradouro || ''),district:String(data.bairro || ''),
        city:String(data.cidade || ''),state:String(data.estado || ''),
      };
      setAddress(previous => ({...previous,...location}));
      setLegacy(null);
      setLookup({state:'success',message:Object.values(location).every(Boolean)
        ? 'Endereço preenchido. Informe o número e, se houver, o complemento.'
        : 'Confira o endereço e complete os campos que faltam.'});
    } catch (error) {
      if (controller.signal.aborted) return;
      setLookup({state:'error',message:error instanceof Error ? error.message : 'Não foi possível consultar o CEP.'});
    }
  }

  function changeCep(value: string) {
    const cep = formatCep(value);
    if (cep === address.cep) return;
    request.current?.abort();
    onEdit();
    setLookup(null);
    setAddress(previous => ({...previous,...emptyLocation,cep}));
    if (cep.length === 9) void lookupCep(cep);
  }

  function clearAddress() {
    request.current?.abort();
    setLookup(null);
    setLegacy(null);
    setAddress({...emptyAddress});
    onEdit();
  }

  const lookingUp = lookup?.state === 'loading';
  return <form className="mp-profile-address" onSubmit={event => onSave(event,draft)} aria-labelledby="mp-address-heading">
    <h2 id="mp-address-heading">Meu endereço</h2>
    <p className="mp-address-help">Digite o CEP para preencher o endereço.</p>
    <div className="mp-address-cep">
      <label htmlFor="mp-address-cep">CEP</label>
      <input id="mp-address-cep" autoComplete="postal-code" inputMode="numeric" pattern="[0-9]{5}-[0-9]{3}"
        placeholder="00000-000" value={address.cep} onChange={event => changeCep(event.target.value)} disabled={busy}/>
    </div>
    {lookup?.state === 'error'
      ? <ErrorBox message={lookup.message} onRetry={() => void lookupCep(address.cep)}/>
      : lookup && <p className="mp-address-help" role="status">{lookup.message}</p>}
    {legacy !== null
      ? <>
        <label htmlFor="mp-address-previous">Endereço cadastrado</label>
        <textarea id="mp-address-previous" rows={2} maxLength={500} value={legacy}
          onChange={event => {setLegacy(event.target.value);onEdit();}} disabled={busy}/>
      </>
      : <div className="mp-address-fields">
        <label>Rua
          <input autoComplete="address-line1" maxLength={120} value={address.street}
            required={needsStreetAndNumber} disabled={busy||lookingUp} onChange={event => edit('street',event.target.value)}/>
        </label>
        <label>Número
          <input placeholder="Nº ou s/n" maxLength={20} value={address.number}
            required={needsStreetAndNumber} disabled={busy} onChange={event => edit('number',event.target.value)}/>
        </label>
        <label className="mp-address-wide">Complemento (opcional)
          <input autoComplete="address-line2" maxLength={100} value={address.complement}
            disabled={busy} onChange={event => edit('complement',event.target.value)}/>
        </label>
        <label className="mp-address-wide">Bairro
          <input autoComplete="address-level3" maxLength={80} value={address.district}
            disabled={busy||lookingUp} onChange={event => edit('district',event.target.value)}/>
        </label>
        <label>Cidade
          <input autoComplete="address-level2" maxLength={80} value={address.city}
            required={needsStreetAndNumber} disabled={busy||lookingUp} onChange={event => edit('city',event.target.value)}/>
        </label>
        <label>UF
          <input autoComplete="address-level1" pattern="[A-Za-z]{2}" maxLength={2} value={address.state}
            required={needsStreetAndNumber} disabled={busy||lookingUp} onChange={event => edit('state',event.target.value.toUpperCase())}/>
        </label>
      </div>}
    <div className="mp-address-actions">
      <button className="mp-btn" type="submit" disabled={busy||lookingUp||draft===saved.trim()||draft.length>500}><Save size={16}/>Salvar endereço</button>
      {draft && <button className="mp-text-btn" type="button" disabled={busy} onClick={clearAddress}>Limpar campos</button>}
    </div>
    {draft.length>500&&<ErrorBox message="Reduza o endereço para até 500 caracteres."/>}
    {feedback&&(feedback.error?<ErrorBox message={feedback.message}/>:<p className="mp-success" role="status">{feedback.message}</p>)}
  </form>;
}
