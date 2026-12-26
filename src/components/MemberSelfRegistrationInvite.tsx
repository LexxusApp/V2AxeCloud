import {useEffect,useRef,useState} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {Copy,MessageCircle,UserPlus,X} from 'lucide-react';
import {authFetch} from '../lib/authenticatedFetch';
import {memberSelfRegistrationEnabled} from '../../lib/memberSelfRegistration';
import './memberSelfRegistrationInvite.css';

type Props={tenantId:string;open?:boolean;onOpenChange?:(value:boolean)=>void;showTrigger?:boolean};
export default function MemberSelfRegistrationInvite({tenantId,open:controlledOpen,onOpenChange,showTrigger=true}:Props) {
  const [internalOpen,setInternalOpen]=useState(false),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0);
  const [invitation,setInvitation]=useState<{tenantId:string;url:string}|null>(null),[qr,setQr]=useState(''),[error,setError]=useState(''),[copied,setCopied]=useState(false);
  const opener=useRef<HTMLElement|null>(null);
  const open=controlledOpen??internalOpen,enabled=memberSelfRegistrationEnabled(tenantId);
  const url=invitation?.tenantId===tenantId?invitation.url:'';
  const changeOpen=(value:boolean)=>{setInternalOpen(value);onOpenChange?.(value);if(value){setError('');setCopied(false);}};
  useEffect(()=>{
    if(!open||!enabled||url)return;
    const controller=new AbortController();let active=true;
    setBusy(true);setError('');
    void (async()=>{
      try {
        const response=await authFetch('/api/v1/members/self-registration/link',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenantId}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
        const data=await response.json();
        if(!response.ok)throw Error(data.error||'Não foi possível abrir o convite.');
        const parsed=new URL(data.url);
        if(parsed.origin!=='https://axecloud.com.br'||parsed.pathname!=='/entrar'||!parsed.searchParams.get('cadastro-membro'))throw Error('O servidor não confirmou o link da casa.');
        if(active)setInvitation({tenantId,url:parsed.href});
      } catch(err) {if(active)setError(err instanceof Error?err.message:'Não foi possível abrir o convite.');}
      finally {if(active)setBusy(false);}
    })();
    return()=>{active=false;controller.abort();};
  },[open,enabled,tenantId,url,retry]);
  useEffect(()=>{
    setQr('');if(!url)return;let active=true;
    void import('qrcode').then(qrcode=>qrcode.toDataURL(url,{width:256,margin:2})).then(value=>{if(active)setQr(value);}).catch(()=>{if(active)setError('Não foi possível gerar o QR Code. Você pode copiar o link.');});
    return()=>{active=false;};
  },[url]);
  if(!enabled)return null;
  return <>
    {showTrigger&&<button type="button" className="m-button" onClick={()=>changeOpen(true)}><UserPlus size={17} aria-hidden="true"/>Convidar membro</button>}
    <Dialog.Root open={open} onOpenChange={changeOpen}><Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay member-invite-overlay"/>
      <Dialog.Content className="dialog member-invite-dialog" aria-describedby="member-invite-description" onOpenAutoFocus={()=>{opener.current=document.activeElement as HTMLElement;}} onCloseAutoFocus={event=>{if(opener.current?.isConnected){event.preventDefault();opener.current.focus();}}}>
        <div className="dialog-heading"><Dialog.Title>Convidar membro</Dialog.Title><Dialog.Close asChild><button type="button" className="icon-button" aria-label="Fechar convite"><X size={21}/></button></Dialog.Close></div>
        <Dialog.Description id="member-invite-description">Compartilhe o convite da casa. O membro confirma o celular por WhatsApp ou SMS, escolhe a própria senha e já entra vinculado ao seu terreiro.</Dialog.Description>
        {busy&&<p role="status">Preparando o convite da casa…</p>}
        {error&&<p role="alert" className="m-form-error">{error}</p>}
        {url&&<>
          <label className="member-invite-link">Link de autocadastro do terreiro<input aria-label="Link de autocadastro do terreiro" readOnly value={url} onFocus={e=>e.currentTarget.select()}/></label>
          <div className="member-invite-actions">
            <button type="button" className="m-button" onClick={async()=>{try{await navigator.clipboard.writeText(url);setCopied(true);}catch{setError('Selecione e copie o link acima.');}}}><Copy size={16} aria-hidden="true"/>{copied?'Link copiado':'Copiar link'}</button>
            <a className="m-button secondary" href={'https://wa.me/?text='+encodeURIComponent('Faça seu cadastro na nossa casa pelo AxéCloud. Confirme seu celular e crie sua senha: '+url)} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} aria-hidden="true"/>Compartilhar no WhatsApp</a>
          </div>
          {copied&&<p role="status">Link copiado. Compartilhe com os membros da casa.</p>}
          {qr&&<figure className="member-invite-qr"><img src={qr} width={256} height={256} alt="QR Code do autocadastro neste terreiro"/><figcaption>Aponte a câmera para se cadastrar.</figcaption></figure>}
          <p className="member-invite-note">O cadastro entra automaticamente e você recebe um aviso no sino. Quem já tem cadastro deve usar o acesso existente ou solicitar um link para definir nova senha.</p>
        </>}
        {!url&&!busy&&<button type="button" className="m-button" onClick={()=>setRetry(value=>value+1)}>Tentar novamente</button>}
      </Dialog.Content>
    </Dialog.Portal></Dialog.Root>
  </>;
}
