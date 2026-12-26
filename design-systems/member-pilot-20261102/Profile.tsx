import '../shared/birthdays.css';
import {useRef,useState,type FormEvent} from 'react';
import {Camera,Save,ShieldCheck} from 'lucide-react';
import {memberSession} from './session';
import {readJson} from './data';
import {uploadFilhoProfilePhoto} from '../../src/lib/filhoProfilePhoto';
import Avatar from './Avatar';
import {Heading,ErrorBox,date} from './ui';
import {PasswordSettings} from './PasswordSettings';
import {DeviceSettings} from './DeviceSettings';
import {ProfileAddress} from './ProfileAddress';

const fields = [
 {key:'nome',label:'Nome completo',type:'text'},
 {key:'data_nascimento',label:'Data de nascimento',type:'date'},
 {key:'orixa_frente',label:'Orixá de frente',type:'text'},
 {key:'adjunto',label:'Adjunto',type:'text'},
] as const;
type Field = typeof fields[number]['key'];
const values=(member:any)=>Object.fromEntries(fields.map(({key})=>[key,key==='data_nascimento'?String(member[key]||'').slice(0,10):String(member[key]||'')])) as Record<Field,string>;

export default function Profile({onUpdate}:{onUpdate:(data:any)=>void;navigate:(tab:string)=>void}){
 const session=memberSession(),[member,setMember]=useState(session.member);
 const [personal,setPersonal]=useState(()=>values(member));
 const savedAddress=String(member.endereco||'');
 const [displayBirthday,setDisplayBirthday]=useState(member.display_birthday!==false);
 const [receiveBirthday,setReceiveBirthday]=useState(member.receive_birthday_greetings!==false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[success,setSuccess]=useState('');
 const [addressFeedback,setAddressFeedback]=useState<{message:string;error?:boolean}|null>(null);
 const file=useRef<HTMLInputElement>(null),lock=useRef(false);
 const update=(data:any)=>{setMember(data);session.member=data;onUpdate(data);};
 const saved=values(member);
 const personalChanged=fields.some(({key})=>personal[key].trim()!==saved[key].trim());
 const birthdayPatch={
  ...(displayBirthday!==(member.display_birthday!==false)&&{display_birthday:displayBirthday}),
  ...(receiveBirthday!==(member.receive_birthday_greetings!==false)&&{receive_birthday_greetings:receiveBirthday}),
 };
 async function save(event:FormEvent,section:'personal'|'address'|'birthday',address=''){
  event.preventDefault();if(lock.current)return;
  const patch=section==='personal'
   ? Object.fromEntries(fields.filter(({key})=>personal[key].trim()!==saved[key].trim()).map(({key})=>[key,personal[key].trim()]))
   : section==='address'?(address!==savedAddress.trim()?{endereco:address}:{}):birthdayPatch;
  if(!Object.keys(patch).length)return;
  lock.current=true;setBusy(true);setError('');setSuccess('');
  if(section==='address')setAddressFeedback(null);
  try{
   const result=await readJson('/api/v1/filho/profile',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(patch)});
   update(result.data);
   if(section==='personal')setPersonal(values(result.data));
   if(section==='birthday'){
    setDisplayBirthday(result.data.display_birthday!==false);
    setReceiveBirthday(result.data.receive_birthday_greetings!==false);
   }
   if(section==='address'){
    setAddressFeedback({message:result.data.endereco?'Endereço salvo no cadastro da casa.':'Endereço removido do cadastro da casa.'});
   }else{
    setSuccess('Alterações salvas no cadastro da casa.');
    window.dispatchEvent(new Event('axecloud:birthdays-updated'));
   }
  }catch(reason){
   if(section==='address')setAddressFeedback({message:reason instanceof Error?reason.message:'Não foi possível salvar o endereço.',error:true});
   else setError(reason instanceof Error?reason.message:'Não foi possível salvar.');
  }
  finally{setBusy(false);lock.current=false;}
 }
 return <div className="mp-profile">
  <Heading title="Meu perfil" text="Seus dados e seu vínculo com a corrente."/>
  <section className="mp-profile-identity">
   <div><Avatar src={member.foto_url} name={member.nome} className="h-24 w-24"/>
    <button className="mp-btn secondary" disabled={busy} onClick={()=>file.current?.click()}><Camera size={16}/>{busy?'Processando…':'Trocar foto'}</button>
    <input className="mp-sr" ref={file} type="file" accept="image/jpeg,image/png,image/webp" aria-label="Escolher foto de perfil" disabled={busy} onChange={async event=>{
     const chosen=event.target.files?.[0];if(!chosen||lock.current)return;event.target.value='';lock.current=true;setBusy(true);setError('');setSuccess('');
     try{const result=await uploadFilhoProfilePhoto(chosen);if(!result.ok)throw Error('error' in result?result.error:'Não foi possível enviar.');update({...member,foto_url:result.publicUrl});setSuccess('Foto atualizada.');}
     catch(reason){setError(reason instanceof Error?reason.message:'Não foi possível enviar a foto.');}
     finally{lock.current=false;setBusy(false);}
    }}/>
   </div>
   <div><span className="mp-status green"><ShieldCheck size={15}/>{member.status||'Na corrente'}</span><h2>{member.nome}</h2><p>{member.cargo||'Membro da casa'}</p><strong>{session.tenant.nome||session.tenant.nome_terreiro||'Sua casa'}</strong></div>
  </section>
  {error&&<ErrorBox message={error}/>}
  {success&&<p className="mp-success" role="status">{success}</p>}
  <div className="mp-profile-grid">
   <form className="mp-paper mp-profile-personal" onSubmit={event=>void save(event,'personal')}>
    <h2>Dados do cadastro</h2>
    <p>Preencha seus dados. As alterações também aparecem no cadastro da zeladoria.</p>
    {fields.map(({key,label,type})=><label key={key} htmlFor={'mp-personal-'+key}>{label}
     <input id={'mp-personal-'+key} type={type} value={personal[key]} disabled={busy} required={key==='nome'} minLength={key==='nome'?3:undefined} maxLength={type==='text'?150:undefined} min={type==='date'?'1900-01-01':undefined} max={type==='date'?new Date().toISOString().slice(0,10):undefined} onChange={event=>setPersonal(prev=>({...prev,[key]:event.target.value}))}/>
    </label>)}
    <button className="mp-btn" type="submit" disabled={busy||!personalChanged}><Save size={16}/>{busy?'Salvando…':'Salvar dados do cadastro'}</button>
    <dl>{[['E-mail',member.email],['WhatsApp',member.whatsapp_phone||member.whatsapp||member.telefone],['Na casa desde',member.data_entrada?date(member.data_entrada):'Não informado']].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value||'Não informado'}</dd></div>)}</dl>
    <p className="mp-muted">Os dados de acesso e a data oficial de entrada são protegidos pela casa.</p>
   </form>
   <div className="mp-paper">
    <ProfileAddress saved={savedAddress} busy={busy} feedback={addressFeedback}
     onEdit={()=>setAddressFeedback(null)} onSave={(event,address)=>void save(event,'address',address)}/>
    <form className="bc-settings" onSubmit={event=>void save(event,'birthday')} aria-labelledby="mp-birthday-heading"><h3 id="mp-birthday-heading">Meu aniversário</h3>
     <label><input type="checkbox" checked={displayBirthday} disabled={busy} onChange={event=>setDisplayBirthday(event.target.checked)}/><span>Mostrar meu aniversário para a casa<small>Seu nome, foto e dia/mês ficam visíveis somente para a corrente.</small></span></label>
     <label><input type="checkbox" checked={receiveBirthday} disabled={busy} onChange={event=>setReceiveBirthday(event.target.checked)}/><span>Receber parabéns automáticos<small>Receba a felicitação da casa no portal e nos canais disponíveis.</small></span></label>
     <button className="mp-btn" type="submit" disabled={busy||!Object.keys(birthdayPatch).length}><Save size={16}/>Salvar preferências</button>
    </form>
    <hr/><h3>Seu acesso é pessoal.</h3><p className="mp-muted">Não compartilhe suas credenciais.</p>
   </div>
  </div><PasswordSettings/><DeviceSettings/>
 </div>;
}
