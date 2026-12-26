import React,{useEffect,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,KeyRound,LoaderCircle,Mail,Phone} from 'lucide-react';
import {LoginFrame,PasswordField} from './LoginFrame';
import {validateStrongPassword,PASSWORD_HINT_PT,humanizePasswordPolicyError} from '../../../lib/passwordPolicy';
import {memberPhoneIdentity} from '../../../lib/memberPhone';
import {navigateTo} from '../../lib/navigation';

export default function PasswordRecovery(){
 const params=new URLSearchParams(window.location.search);
 const member=['filho','membro','filho-de-santo','filhos','1','true'].includes(params.get('modo')||params.get('mode')||'');
 const mode=member?'filho':'zelador',login=`/entrar?modo=${mode}`;
 const [email,setEmail]=useState(()=>params.get('email')?.trim()||''),[phone,setPhone]=useState('');
 const [channel,setChannel]=useState<'whatsapp'|'sms'>('whatsapp'),[step,setStep]=useState<'request'|'confirm'>('request');
 const [challengeId,setChallengeId]=useState(''),[code,setCode]=useState(''),[password,setPassword]=useState(''),[confirmation,setConfirmation]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[info,setInfo]=useState(''),[seconds,setSeconds]=useState(0);
 const locked=useRef(false),heading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{heading.current?.focus({preventScroll:true});},[step]);
 useEffect(()=>{if(!seconds)return;const id=window.setTimeout(()=>setSeconds(value=>Math.max(0,value-1)),1000);return()=>clearTimeout(id);},[seconds]);
 async function submit(event:React.FormEvent){
  event.preventDefault();if(locked.current)return;
  setError('');setInfo('');
  if(!member&&!email.trim().includes('@')){setError('Informe o e-mail de login da gestão.');return;}
  if(!memberPhoneIdentity(phone)){setError('Informe o celular cadastrado com DDD ou +DDI.');return;}
  if(step==='confirm'){
   if(!/^\d{6}$/.test(code)){setError('Digite o código de 6 dígitos.');return;}
   const check=validateStrongPassword(password);
   if(!check.ok){setError('message' in check?check.message:'Confira sua senha.');return;}
   if(member&&(/\s/.test(password)||password.length>128)){setError('Use até 128 caracteres, sem espaços.');return;}
   if(password!==confirmation){setError('A confirmação da nova senha não confere.');return;}
  }
  locked.current=true;setBusy(true);
  try{
   const action=step==='request'?'request':'confirm';
   const endpoint=member?`/api/v1/filho/password-recovery/${action}`:`/api/v1/auth/forgot-password/${action}`;
   const payload=member?(step==='request'?{whatsapp:phone,channel}:{challengeId,code,newPassword:password,confirmPassword:confirmation}):
    {loginEmail:email.trim().toLowerCase(),whatsapp:phone.replace(/\D/g,''),...(step==='confirm'?{code,newPassword:password,confirmPassword:confirmation}:{})};
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
   const data=await response.json().catch(()=>({}));
   if(!response.ok){const retry=Number(response.headers.get('Retry-After'));if(retry>0)setSeconds(retry);throw Error(data.error||'Não foi possível concluir. Tente novamente.');}
   if(step==='confirm'){setPassword('');setConfirmation('');navigateTo(`${login}&updated=true`,true);return;}
   setChallengeId(data.challengeId||'');setCode('');setStep('confirm');setSeconds(Number(data.retryAfter)||60);
   setInfo(data.message||'Se os dados coincidirem com seu cadastro, enviamos um código de 6 dígitos.');
  }catch(e){setError(humanizePasswordPolicyError(e,e instanceof Error?e.message:'Não foi possível recuperar o acesso.'));}
  finally{locked.current=false;setBusy(false);}
 }
 function requestAgain(){setStep('request');setCode('');setPassword('');setConfirmation('');setError('');setInfo('');}
 return <LoginFrame><section className="login-shell recovery-shell" aria-labelledby="recovery-title">
  <a className="back-button" href={login}><ArrowLeft size={17}/>Voltar para entrar</a>
  <div className="welcome-mark"><KeyRound size={25}/></div><h1 id="recovery-title" ref={heading} tabIndex={-1}>{step==='request'?'Recuperar meu acesso':'Definir nova senha'}</h1>
  <p className="intro">{step==='confirm'?'Digite o código recebido e escolha uma nova senha.':member?'Use o celular que está no seu cadastro de membro.':'Informe o e-mail e o WhatsApp cadastrados pela gestão da casa.'}</p>
  <form onSubmit={submit}>
   {step==='request'?<>
    {!member&&<div className="field"><label htmlFor="recovery-email">E-mail da gestão</label><div className="input-wrap"><Mail className="input-icon" size={18}/><input id="recovery-email" type="email" autoComplete="username" autoCapitalize="none" value={email} onChange={e=>setEmail(e.target.value)} required maxLength={254} disabled={busy}/></div></div>}
    <div className="field"><label htmlFor="recovery-phone">Celular cadastrado, com DDD</label><div className="input-wrap"><Phone className="input-icon" size={18}/><input id="recovery-phone" type="tel" autoComplete="tel" placeholder="(11) 99999-9999" value={phone} onChange={e=>setPhone(e.target.value)} required maxLength={32} disabled={busy}/></div></div>
    {member&&<fieldset className="channel-options" disabled={busy}><legend>Receber código por</legend><label><input type="radio" name="channel" checked={channel==='whatsapp'} onChange={()=>setChannel('whatsapp')}/> WhatsApp</label><label><input type="radio" name="channel" checked={channel==='sms'} onChange={()=>setChannel('sms')}/> SMS</label></fieldset>}
   </>:<>
    <div className="field"><label htmlFor="recovery-code">Código de 6 dígitos</label><div className="input-wrap"><KeyRound className="input-icon" size={18}/><input id="recovery-code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} required disabled={busy}/></div></div>
    <PasswordField id="recovery-password" label="Nova senha" value={password} onChange={setPassword} autoComplete="new-password" disabled={busy}/>
    <PasswordField id="recovery-confirmation" label="Confirme a nova senha" value={confirmation} onChange={setConfirmation} autoComplete="new-password" disabled={busy}/>
    <p className="field-hint">{PASSWORD_HINT_PT}{member?' Sem espaços.':''}</p>
   </>}
   {info&&<p className="help-box" role="status">{info}</p>}{error&&<p className="error" role="alert">{error}</p>}
   <button className="submit" type="submit" disabled={busy||(step==='request'&&seconds>0)}>{busy?<><LoaderCircle className="spinner" size={18}/>Aguarde…</>:<>{step==='confirm'?'Salvar nova senha':seconds>0?`Solicitar em ${seconds}s`:'Enviar código'}<ArrowRight size={18}/></>}</button>
  </form>
  {step==='confirm'&&<button className="text-button" type="button" disabled={busy} onClick={requestAgain}>{member?'Não recebi. Reenviar ou tentar SMS':'Não recebi. Solicitar outro código'}</button>}
  {member&&<div className="first-access"><strong>Também pode contar com sua casa.</strong><p>A zeladoria pode enviar um link para você definir uma nova senha. Se mudou de número ou participa de mais de uma casa, use essa alternativa.</p></div>}
 </section></LoginFrame>;
}
