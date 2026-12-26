"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {X,Check} from "lucide-react";
import "./contact.css";

export default function ContactDialog({open,onClose}:{open:boolean;onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),[name,setName]=useState(""),[email,setEmail]=useState(""),[message,setMessage]=useState(""),[website,setWebsite]=useState(""),[busy,setBusy]=useState(false),[sent,setSent]=useState(false),[error,setError]=useState("");
 const working=useRef(false),requestId=useRef("");
 useEffect(()=>{const el=dialog.current;if(!el)return;if(open&&!el.open){el.showModal();setError("");}else if(!open&&el.open)el.close();},[open]);
 async function submit(event:FormEvent<HTMLFormElement>){event.preventDefault();if(working.current)return;working.current=true;setBusy(true);setError("");
  try{requestId.current ||= crypto.randomUUID();const r=await fetch('/api/public/contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:requestId.current,name:name.trim(),email:email.trim(),message:message.trim(),website}),signal:AbortSignal.timeout(35000)});const data=await r.json().catch(()=>null);if(!r.ok||data?.ok!==true)throw Error(data?.error||'Não foi possível enviar sua mensagem. Tente novamente.');setSent(true);setName('');setEmail('');setMessage('');requestId.current='';}
  catch(reason){setError(reason instanceof Error&&reason.name!=='TimeoutError'?reason.message:'Não foi possível confirmar o envio. Aguarde um momento e tente novamente.');}
  finally{working.current=false;setBusy(false);}
 }
 const close=()=>{onClose();if(sent)setSent(false);};
 return <dialog ref={dialog} className="cx-contact-dialog" aria-labelledby="cx-contact-title" aria-describedby="cx-contact-description" onCancel={event=>{event.preventDefault();close();}} onClick={event=>{if(event.target===event.currentTarget)close();}} data-lenis-prevent>
  <button type="button" className="cx-contact-close" aria-label="Fechar formulário" onClick={close}><X size={20}/></button>
  <p className="cx-contact-eyebrow">CONVERSE COM A GENTE</p><h2 id="cx-contact-title">Fale conosco</h2><p id="cx-contact-description">Escreva sua dúvida ou sugestão. Nossa equipe responderá pelo e-mail informado.</p>
  {sent?<div className="cx-contact-success" role="status"><Check size={28}/><h3>Mensagem enviada.</h3><p>Recebemos seu contato. Confira também a caixa de spam ao aguardar nossa resposta.</p><button type="button" onClick={close}>Concluir</button></div>:<form onSubmit={event=>void submit(event)} aria-busy={busy}>
   <label htmlFor="cx-contact-name">Seu nome</label><input id="cx-contact-name" name="name" autoComplete="name" required minLength={2} maxLength={120} value={name} onChange={e=>{setName(e.target.value);requestId.current='';}} disabled={busy}/>
   <label htmlFor="cx-contact-email">E-mail</label><input id="cx-contact-email" name="email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={e=>{setEmail(e.target.value);requestId.current='';}} disabled={busy}/>
   <label htmlFor="cx-contact-message">Sua mensagem</label><textarea id="cx-contact-message" name="message" required minLength={10} maxLength={4000} rows={5} value={message} onChange={e=>{setMessage(e.target.value);requestId.current='';}} disabled={busy}/>
   <div className="cx-contact-trap" aria-hidden="true"><label>Site<input name="website" tabIndex={-1} autoComplete="off" value={website} onChange={e=>setWebsite(e.target.value)}/></label></div>
   {error&&<p className="cx-contact-error" role="alert">{error}</p>}
   <p className="cx-contact-privacy">Usaremos seus dados para responder a esta mensagem. <a href="/privacidade" target="_blank" rel="noreferrer">Política de privacidade</a></p>
   <button className="cx-contact-send" type="submit" disabled={busy}>{busy?'Enviando…':'Enviar mensagem'}</button>
  </form>}
 </dialog>;
}
