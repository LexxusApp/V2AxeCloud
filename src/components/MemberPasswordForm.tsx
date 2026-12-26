import {useEffect, useRef, useState} from 'react';
import {resendMemberAccess} from '../lib/memberPassword';

export default function MemberPasswordForm({memberId,tenantId,login}:{memberId:string;tenantId:string;login:string}) {
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
  const generation=useRef(0);
  useEffect(()=>{generation.current++;setBusy(false);setMessage('');setError('');return()=>{generation.current++;};},[memberId,tenantId]);
  async function resend() {
    if(busy)return;
    const current=++generation.current;
    setBusy(true);setError('');setMessage('');
    try {
      await resendMemberAccess(memberId,tenantId);
      if(generation.current===current)setMessage('Envio ao WhatsApp aceito. O membro abre o link e define a própria senha.');
    } catch(err) {
      if(generation.current===current)setError(err instanceof Error?err.message:'Não foi possível enviar o link. Tente novamente.');
    } finally {if(generation.current===current)setBusy(false);}
  }
  return <section className="m-member-resend" aria-labelledby="member-resend-title">
    <h3 id="member-resend-title">Link para definir nova senha</h3>
    <p>O membro recebe um link temporário de uso único no WhatsApp cadastrado. Ao abrir, define a própria senha e já pode entrar. O cadastro e o histórico são preservados.</p>
    {login&&<p>Identificação de acesso: <strong>{login}</strong></p>}
    <button type="button" className="m-button min-h-11 rounded-xl bg-[#1F5942] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy} onClick={()=>void resend()}>{busy?'Enviando link…':'Enviar link para definir nova senha'}</button>
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert" className="m-form-error">{error}</p>}
  </section>;
}
