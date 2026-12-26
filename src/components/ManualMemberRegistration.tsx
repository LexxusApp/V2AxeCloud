import {useRef,useState,type FormEvent} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {Check,Wallet,X} from 'lucide-react';
import MemberPhoneInput from './MemberPhoneInput';
import {validateManualMemberInput,type ManualMemberInput} from '../../lib/memberManualEnrollment';

type Result = {success:boolean;data:{id:string};delivery:{sent:boolean;status:string};message:string};
type Props = {today:string;onClose:()=>void;onCreate:(requestId:string,input:ManualMemberInput)=>Promise<Result>;onRegistered:(result:Result)=>void};
export default function ManualMemberRegistration({today,onClose,onCreate,onRegistered}:Props) {
  const requestId=useRef(crypto.randomUUID()),inFlight=useRef(false),lastAttempt=useRef('');
  const [input,setInput]=useState<ManualMemberInput>({nome:'',email:'',whatsapp_phone:'',data_entrada:today,cargo:'',
    mensalidade_isento:false,display_birthday:true,receive_birthday_greetings:true});
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const change=<K extends keyof ManualMemberInput>(key:K,value:ManualMemberInput[K])=>setInput(current=>({...current,[key]:value}));
  async function save(event:FormEvent) {
    event.preventDefault();if(inFlight.current)return;
    let validated:ManualMemberInput;
    try {validated=validateManualMemberInput(input);}catch(err){setError((err as Error).message);return;}
    const fingerprint=JSON.stringify(validated);
    // An unchanged retry keeps its key even when the response was lost.
    if(lastAttempt.current&&lastAttempt.current!==fingerprint)requestId.current=crypto.randomUUID();
    lastAttempt.current=fingerprint;inFlight.current=true;setBusy(true);setError('');
    try {
      const result=await onCreate(requestId.current,validated);
      if(!result.success||!result.data?.id)throw Error('Confira a corrente antes de repetir o cadastro.');
      onRegistered(result);
    }catch(err){setError(err instanceof Error?err.message:'Não foi possível confirmar. Confira a corrente antes de repetir.');}
    finally{inFlight.current=false;setBusy(false);}
  }
  return <Dialog.Root open onOpenChange={open=>{if(!open&&!inFlight.current)onClose();}}><Dialog.Portal>
    <Dialog.Overlay className="dialog-overlay"/>
    <Dialog.Content className="dialog m-editor" onEscapeKeyDown={event=>{if(busy)event.preventDefault();}} onInteractOutside={event=>{if(busy)event.preventDefault();}}>
      <div className="dialog-heading"><Dialog.Title>Novo membro</Dialog.Title><Dialog.Close asChild><button type="button" disabled={busy} className="icon-button" aria-label="Fechar cadastro"><X size={21}/></button></Dialog.Close></div>
      <Dialog.Description>Cadastre o membro na casa. Ele receberá o login e um link pelo WhatsApp para definir a própria senha.</Dialog.Description>
      <form onSubmit={event=>void save(event)} className="m-editor-form">
        <fieldset disabled={busy} className="m-form-wide" style={{display:'contents'}}>
          <label className="m-form-wide">Nome completo *<input required minLength={3} maxLength={120} autoComplete="name" value={input.nome} onChange={e=>change('nome',e.target.value)}/></label>
          <label>E-mail (opcional)<input type="email" maxLength={254} autoComplete="email" value={input.email} onChange={e=>change('email',e.target.value)}/></label>
          <MemberPhoneInput label="WhatsApp" required value={input.whatsapp_phone} onChange={value=>change('whatsapp_phone',value)} disabled={busy}/>
          <label>Data de entrada na casa *<input type="date" required value={input.data_entrada} onChange={e=>change('data_entrada',e.target.value)}/></label>
          <label>Cargo / função *<input required maxLength={60} value={input.cargo} onChange={e=>change('cargo',e.target.value)}/></label>
          <fieldset className={`m-monthly-choice m-form-wide${input.mensalidade_isento?' is-exempt':''}`} disabled={busy}>
            <legend><Wallet size={18} aria-hidden="true"/>Mensalidade deste membro</legend>
            <div className="m-monthly-options" role="group" aria-label="Cobrança de mensalidade">
              <button type="button" aria-pressed={!input.mensalidade_isento} onClick={()=>change('mensalidade_isento',false)}><span className="m-monthly-dot"/><span><strong>Mensalidade ativa</strong><small>Gerar mensalidades automaticamente</small></span>{!input.mensalidade_isento&&<Check size={18}/>}</button>
              <button type="button" aria-pressed={input.mensalidade_isento} onClick={()=>change('mensalidade_isento',true)}><span className="m-monthly-dot"/><span><strong>Isento de mensalidade</strong><small>Sem novas cobranças e lembretes</small></span>{input.mensalidade_isento&&<Check size={18}/>}</button>
            </div>
          </fieldset>
          <label className="m-form-wide" style={{display:'flex',alignItems:'center',gap:10}}><input style={{width:18,minHeight:18}} type="checkbox" checked={input.display_birthday} onChange={e=>change('display_birthday',e.target.checked)}/>Mostrar aniversário para a casa</label>
          <label className="m-form-wide" style={{display:'flex',alignItems:'center',gap:10}}><input style={{width:18,minHeight:18}} type="checkbox" checked={input.receive_birthday_greetings} onChange={e=>change('receive_birthday_greetings',e.target.checked)}/>Receber parabéns automáticos</label>
          <p className="m-help m-form-wide">As preferências de aniversário serão usadas quando a data de nascimento for preenchida no perfil.</p>
        </fieldset>
        {error&&<p role="alert" className="m-form-error m-form-wide">{error}</p>}
        <div className="m-form-footer m-form-wide"><p>O acesso será enviado ao WhatsApp informado.</p><button disabled={busy} type="submit" className="m-button"><Check size={17}/>{busy?'Cadastrando…':'Cadastrar e enviar acesso'}</button></div>
      </form>
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>;
}
