import {useId,useRef,useState,type FormEvent} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {Eye,EyeOff,LockKeyhole} from 'lucide-react';
import {supabase} from '../lib/supabase';
import {PASSWORD_HINT_PT,validateStrongPassword} from '../../lib/passwordPolicy';

/** Opening/previews never consume the link. Password validation precedes one-use verification. */
export default function MemberAccessLink({token}:{token:string}){
 const id=useId(),submitting=useRef(false);
 const [password,setPassword]=useState(''),[confirmation,setConfirmation]=useState('');
 const [visible,setVisible]=useState(false),[busy,setBusy]=useState(false),[saved,setSaved]=useState(false);
 const [error,setError]=useState(''),[unavailable,setUnavailable]=useState(!/^(?:[a-f0-9]{56}|[a-f0-9]{64})$/i.test(token));
 async function enter(event:FormEvent){
  event.preventDefault();if(submitting.current||saved||unavailable)return;
  const policy=validateStrongPassword(password);
  if(!policy.ok||/\s/.test(password)){setError(PASSWORD_HINT_PT+' Não use espaços.');return;}
  if(password!==confirmation){setError('A confirmação da nova senha não confere.');return;}
  submitting.current=true;setBusy(true);setError('');
  try{
   const response=await fetch('/api/v1/filho/access-link/complete',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({token,newPassword:password,confirmPassword:confirmation}),cache:'no-store',signal:AbortSignal.timeout(30000)});
   const result=await response.json();
   if(!response.ok||result.success!==true){if([401,409,500].includes(response.status))setUnavailable(true);throw Error(result.error||'Não foi possível concluir o acesso. Solicite um novo link à zeladoria.');}
   setSaved(true);setPassword('');setConfirmation('');
   history.replaceState(null,'',location.pathname+location.search);
   const keys=['axecloud_is_filho','axecloud_is_filho_user_id'];const previous=keys.map(key=>localStorage.getItem(key));
   try{
    localStorage.setItem(keys[0],'true');localStorage.setItem(keys[1],result.userId);
    const {error:authError}=await supabase.auth.setSession(result.session);
    if(authError)throw authError;
    window.location.replace('/dashboard?space=member');
   }catch{
    keys.forEach((key,index)=>{const value=previous[index];if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);});
    setError('Sua nova senha foi salva. Não foi possível abrir o portal agora; entre com seu login e a senha que acabou de criar.');
   }
  }catch(err){setError(err instanceof Error&&err.name!=='TimeoutError'&&err.name!=='AbortError'?err.message:'Não foi possível confirmar a conclusão. Tente entrar com a nova senha; se necessário, solicite outro link à zeladoria.');}
  finally{submitting.current=false;setBusy(false);}
 }
 const inputClass='mt-2 min-h-12 w-full rounded-xl border border-[#d4ded5] bg-white px-4 py-3 text-base text-[#173c2b] outline-none focus:border-[#1f5942] focus:ring-2 focus:ring-[#1f5942]/20 disabled:opacity-60';
 return <main className="min-h-screen bg-[#f3f5f4] px-5 py-16 text-[#173c2b] flex items-center justify-center">
  <section className="w-full max-w-md rounded-2xl border border-[#dce4dc] bg-white p-7 text-center shadow-sm"><p className="text-sm font-semibold">AxéCloud · Acesso do membro</p><h1 className="mt-4 text-2xl font-semibold">Seu próximo acesso começa aqui</h1><p className="mt-4 text-sm leading-7">Defina sua senha para entrar no portal e acessar sua casa nas próximas vezes.</p></section>
  <Dialog.Root open modal><Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-[300] bg-[#102b20]/60 backdrop-blur-sm"/>
   <Dialog.Content onEscapeKeyDown={event=>event.preventDefault()} onInteractOutside={event=>event.preventDefault()}
    className="fixed left-1/2 top-1/2 z-[301] max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[#dce4dc] bg-white p-6 text-[#173c2b] shadow-2xl outline-none sm:p-8">
    <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-xl bg-[#e9f0e9]"><LockKeyhole size={23} aria-hidden="true"/></div>
    <Dialog.Title className="text-2xl font-semibold leading-tight">Defina sua nova senha</Dialog.Title>
    <Dialog.Description className="mt-3 text-sm leading-6 text-[#53685b]">Para concluir o acesso enviado pela zeladoria, escolha a senha que você vai usar nas próximas entradas.</Dialog.Description>
    {!unavailable&&!saved&&<form onSubmit={event=>void enter(event)} className="mt-6 grid gap-5">
     <div><label htmlFor={id+'-password'} className="text-sm font-semibold">Nova senha</label><input id={id+'-password'} type={visible?'text':'password'} autoComplete="new-password" minLength={8} maxLength={128} required disabled={busy} value={password} onChange={e=>setPassword(e.target.value)} aria-describedby={id+'-hint'} className={inputClass}/></div>
     <div><label htmlFor={id+'-confirmation'} className="text-sm font-semibold">Confirmar nova senha</label><input id={id+'-confirmation'} type={visible?'text':'password'} autoComplete="new-password" minLength={8} maxLength={128} required disabled={busy} value={confirmation} onChange={e=>setConfirmation(e.target.value)} className={inputClass}/></div>
     <button type="button" onClick={()=>setVisible(v=>!v)} disabled={busy} className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#d4ded5] px-3 text-sm font-semibold disabled:opacity-60">{visible?<EyeOff size={18} aria-hidden="true"/>:<Eye size={18} aria-hidden="true"/>}{visible?'Ocultar senha':'Mostrar senha'}</button>
     <p id={id+'-hint'} className="text-sm leading-6 text-[#53685b]">{PASSWORD_HINT_PT} Não use espaços.</p>
     <button type="submit" disabled={busy} className="min-h-12 w-full rounded-xl bg-[#1f5942] px-4 py-3 font-semibold text-white disabled:opacity-60">{busy?'Salvando e entrando…':'Salvar senha e entrar'}</button>
    </form>}
    {unavailable&&!error&&<p role="alert" className="mt-5 text-sm leading-6 text-red-700">Este link é inválido. Solicite um novo acesso à zeladoria.</p>}
    {error&&<p role="alert" className="mt-5 text-sm leading-6 text-red-700">{error}</p>}
    {(unavailable||saved)&&<a href="/entrar?modo=filho" className="mt-6 flex min-h-12 items-center justify-center rounded-xl bg-[#1f5942] px-4 py-3 text-center font-semibold text-white">Entrar com minha senha</a>}
   </Dialog.Content></Dialog.Portal></Dialog.Root>
 </main>;
}
