import {useEffect, useState, type FormEvent} from 'react';
import {supabase} from '../lib/supabase';
import MemberPhoneInput from '../components/MemberPhoneInput';
import {PASSWORD_HINT_PT} from '../../lib/passwordPolicy';
import {validMemberPassword} from '../../lib/memberRegistrationValidation';
import {memberRegistrationSmsPhone, type MemberRegistrationChannel} from '../../lib/memberRegistrationChannel';
import './memberSelfRegistration.css';

async function request(url: string, body?: unknown) {
  const response = await fetch(url,{method:body === undefined ? 'GET':'POST',headers:{'Content-Type':'application/json'},
    ...(body === undefined ? {} : {body:JSON.stringify(body)}),cache:'no-store',signal:AbortSignal.timeout(30000)});
  const data = await response.json();
  if (!response.ok) throw Object.assign(Error(data.error || 'Não foi possível continuar. Tente novamente.'), {code:data.code,retryAfter:Number(response.headers.get('Retry-After'))||0});
  return data;
}
export default function MemberSelfRegistration() {
  const token = new URLSearchParams(window.location.search).get('cadastro-membro') || '';
  const base = '/api/v1/members/self-registration/'+encodeURIComponent(token);
  const [house,setHouse] = useState(''),[loading,setLoading] = useState(true),[busy,setBusy] = useState(false);
  const [error,setError] = useState(''),[fatal,setFatal] = useState(false),[existing,setExisting] = useState(false);
  const [name,setName] = useState(''),[phone,setPhone] = useState(''),[password,setPassword] = useState(''),[confirmation,setConfirmation] = useState('');
  const [challenge,setChallenge] = useState(''),[code,setCode] = useState(''),[retryAt,setRetryAt] = useState(0),[seconds,setSeconds] = useState(0);
  const [completed,setCompleted] = useState(''),[signedIn,setSignedIn] = useState(false);
  const [channel,setChannel] = useState<MemberRegistrationChannel>('whatsapp'),[smsEnabled,setSmsEnabled] = useState(false);
  const canSms = smsEnabled && Boolean(memberRegistrationSmsPhone(phone));
  useEffect(() => {
    let active = true;
    document.title = 'Cadastro de membro | AxéCloud';
    request(base).then(data => {if(active){setHouse(data.houseName);setSmsEnabled(data.channels?.sms===true);}}).catch(err => {if(active){setError(err.message);setFatal(true);}}).finally(() => {if(active)setLoading(false);});
    void supabase.auth.getSession().then(({data}) => {if(active)setSignedIn(Boolean(data.session));});
    return () => {active=false;};
  },[base]);
  useEffect(() => {const update=()=>setSeconds(Math.max(0,Math.ceil((retryAt-Date.now())/1000)));update();const timer=setInterval(update,1000);return()=>clearInterval(timer);},[retryAt]);
  async function sendCode(event?: FormEvent, requestedChannel: MemberRegistrationChannel = channel) {
    event?.preventDefault();
    if (busy) return;
    setError('');setExisting(false);
    if (name.trim().length<3 || !validMemberPassword(password) || password!==confirmation) {setError('Confira seu nome, a senha e a confirmação. '+PASSWORD_HINT_PT);return;}
    setBusy(true);
    try {const result=await request(base+'/request',{phone,channel:requestedChannel});setChallenge(result.challengeId);setChannel(result.channel||requestedChannel);setCode('');setRetryAt(Date.now()+result.retryAfter*1000);}
    catch(err:any) {setError(err.message || 'Não foi possível enviar. Tente novamente.');if(err.retryAfter)setRetryAt(Date.now()+err.retryAfter*1000);}
    finally {setBusy(false);}
  }
  async function enter(memberId: string) {
    const session=await request('/api/auth/filho-login',{identifier:memberId,password});
    const {error:sessionError}=await supabase.auth.setSession({access_token:session.access_token,refresh_token:session.refresh_token});
    if(sessionError)throw sessionError;
    window.location.assign('/dashboard?space=member');
  }
  async function complete(event: FormEvent) {
    event.preventDefault();if(busy)return;setBusy(true);setError('');
    try {
      const result=await request(base+'/complete',{challengeId:challenge,code,name,password,confirmPassword:confirmation});
      setCompleted(result.memberId);
      try {await enter(result.memberId);} catch {setError('Seu cadastro foi concluído. Não foi possível abrir a sessão agora; entre com seu WhatsApp e a senha que criou.');}
    } catch(err:any) {setError(err.message || 'Não foi possível confirmar. Tente novamente.');setExisting(err.code==='already_registered');}
    finally {setBusy(false);}
  }
  return <main className="member-join"><section className="member-join-card" aria-labelledby="member-join-title">
    <a className="member-join-brand" href="https://axecloud.com.br">AxéCloud</a>
    <p className="member-join-eyebrow">Cadastro de membro</p>
    <h1 id="member-join-title">{loading?'Abrindo o convite…':house||'Convite indisponível'}</h1>
    {!fatal&&!loading&&<p>Faça seu cadastro para acessar o espaço de membro desta casa.</p>}
    {signedIn&&!completed&&!fatal&&<p className="member-join-notice">Você já está conectado a uma conta. Para cadastrar outra pessoa, abra este link em uma janela anônima ou em outro dispositivo. <a href="/dashboard">Voltar ao painel</a></p>}
    {error&&<p role="alert" className="member-join-error">{error}</p>}
    {fatal&&<button type="button" onClick={()=>window.location.reload()}>Tentar novamente</button>}
    {!loading&&!fatal&&!signedIn&&!completed&&(!challenge?<form onSubmit={event=>void sendCode(event,'whatsapp')}>
      <label>Seu nome<input autoComplete="name" required minLength={3} maxLength={120} value={name} onChange={e=>setName(e.target.value)} disabled={busy}/></label>
      <MemberPhoneInput label="Seu WhatsApp" value={phone} onChange={setPhone} required disabled={busy}/>
      <label>Crie sua senha<input type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)} disabled={busy}/></label>
      <label>Confirme sua senha<input type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={confirmation} onChange={e=>setConfirmation(e.target.value)} disabled={busy}/></label>
      <small>{PASSWORD_HINT_PT} Não use espaços.</small>
      <p className="member-join-terms">Ao continuar, você concorda com os <a href="/termos" target="_blank" rel="noreferrer">Termos de Uso</a> e declara ter lido a <a href="/privacidade" target="_blank" rel="noreferrer">Política de Privacidade</a>.</p>
      <button type="submit" disabled={busy||seconds>0}>{busy?'Enviando código…':seconds>0?`Aguarde ${seconds}s`:'Receber código no WhatsApp'}</button>
      {smsEnabled&&<button className="member-join-secondary" type="button" disabled={busy||seconds>0||!canSms} onClick={()=>void sendCode(undefined,'sms')}>Receber código por SMS</button>}
      {smsEnabled&&phone&&!canSms&&<small>SMS disponível para celulares brasileiros com DDD.</small>}
    </form>:<form onSubmit={complete}>
      <p>Digite o código enviado {channel==='sms'?'por SMS para':'ao WhatsApp'} <strong>{phone}</strong>. Ele vale por 10 minutos.</p>
      <label>Código de confirmação<input autoFocus inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} disabled={busy}/></label>
      <button type="submit" disabled={busy||code.length!==6}>{busy?'Confirmando…':'Confirmar e entrar'}</button>
      <button className="member-join-secondary" type="button" disabled={busy||seconds>0} onClick={()=>void sendCode()}>{seconds>0?`Reenviar código em ${seconds}s`:channel==='sms'?'Reenviar código por SMS':'Reenviar código pelo WhatsApp'}</button>
      {(channel==='sms'||canSms)&&<button className="member-join-secondary" type="button" disabled={busy||seconds>0} onClick={()=>void sendCode(undefined,channel==='sms'?'whatsapp':'sms')}>{channel==='sms'?'Receber código no WhatsApp':'Não recebi no WhatsApp — receber por SMS'}{seconds>0?` (${seconds}s)`:''}</button>}
      <button className="member-join-secondary" type="button" disabled={busy} onClick={()=>{setChallenge('');setCode('');setError('');}}>Corrigir meus dados</button>
    </form>)}
    {(existing||completed)&&<a className="member-join-login" href="/entrar?modo=filho">Entrar com WhatsApp e senha</a>}
    {!loading&&!fatal&&!completed&&!signedIn&&<small className="member-join-footer">Seu cadastro será vinculado a {house}. Você pode completar os demais dados depois.</small>}
  </section></main>;
}
