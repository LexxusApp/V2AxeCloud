import {useEffect,useRef,useState} from 'react';
import {authFetch} from '../../lib/authenticatedFetch';
import {isMercadoPagoPilot} from '../../../lib/mercadoPagoMonthly';
import {CreditCard,LockKeyhole,QrCode,RefreshCw,X} from 'lucide-react';
import MercadoPagoBrand from './MercadoPagoBrand';
import './mercado-pago.css';
let sdkPromise:Promise<any>|undefined;
function sdk(){
  if((window as any).MercadoPago)return Promise.resolve((window as any).MercadoPago);
  if(!sdkPromise)sdkPromise=new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src='https://sdk.mercadopago.com/js/v2';script.async=true;
    const fail=()=>{script.remove();sdkPromise=undefined;reject(Error('Não foi possível carregar o formulário do cartão. Tente novamente ou escolha Pix.'));};
    script.onload=()=>{const client=(window as any).MercadoPago;if(client)resolve(client);else fail();};script.onerror=fail;document.head.append(script);
  });
  return sdkPromise;
}
async function request(url:string,body?:unknown,signal?:AbortSignal){
  const response=await authFetch(url,{...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),signal});
  const data=await response.json();if(!response.ok)throw Object.assign(Error(data.error||'Não foi possível consultar o pagamento.'),{attemptId:data.attemptId,status:response.status});return data;
}
function profilePayer(raw?:{email?:unknown;cpf?:unknown}){
  const email=String(raw?.email||'').trim().toLowerCase(),cpf=String(raw?.cpf||'').replace(/\D/g,'');
  return {email:/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&!email.endsWith('.internal')&&email.length<=254?email:'',cpf:cpf.length===11?cpf:''};
}
type Props={tenantId:string;debt:{id:string;descricao?:string};payer?:{email?:unknown;cpf?:unknown};onClose:()=>void;onPaid:()=>void};
export default function MercadoPagoMonthlyDialog(p:Props){
  const dialog=useRef<HTMLDialogElement>(null),[context,setContext]=useState<any>(null),[payment,setPayment]=useState<any>(null);
  const [method,setMethod]=useState('pix'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [cardLoading,setCardLoading]=useState(false),[cardError,setCardError]=useState(''),[cardRetry,setCardRetry]=useState(0);
  const [payEmail,setPayEmail]=useState(()=>profilePayer(p.payer).email),[payCpf,setPayCpf]=useState(()=>profilePayer(p.payer).cpf);
  const [editPayer,setEditPayer]=useState(()=>{const saved=profilePayer(p.payer);return !saved.email||!saved.cpf;});
  const lock=useRef(false),attempt=useRef(crypto.randomUUID()),lastBody=useRef<any>(null),paid=useRef(false),alive=useRef(true);
  const mountId=useRef(`axe-mp-card-${crypto.randomUUID()}`);
  const challengeId=useRef(`axe-mp-challenge-${crypto.randomUUID()}`);
  const onPaid=useRef(p.onPaid);onPaid.current=p.onPaid;
  function accept(next:any){
    if(!alive.current)return;setPayment(next);setError('');
    if(next.confirmed&&!paid.current){paid.current=true;onPaid.current();}
  }
  useEffect(()=>{
    alive.current=true;const controller=new AbortController();dialog.current?.showModal();
    if(isMercadoPagoPilot(p.tenantId))request(`/api/v1/mercadopago/monthly/context?tenant_id=${encodeURIComponent(p.tenantId)}&debt_id=${encodeURIComponent(p.debt.id)}`,undefined,controller.signal)
      .then(data=>{if(!controller.signal.aborted){setContext(data);if(data.payment)accept(data.payment);}})
      .catch(reason=>{if(!controller.signal.aborted)setError(reason.message);});
    return ()=>{alive.current=false;controller.abort();};
  },[p.tenantId,p.debt.id]);
  async function submit(form:any){
    if(lock.current)return;lock.current=true;setBusy(true);setError('');
    const body=lastBody.current||{tenant_id:p.tenantId,debt_id:p.debt.id,attempt_id:attempt.current,method,form,
      expected_amount_cents:Math.round(Number(context?.amount)*100)};
    lastBody.current=body;
    try{const data=await request('/api/v1/mercadopago/monthly/pay',body);accept(data.payment);}
    catch(reason:any){if(alive.current){setError(reason.message);
      if(reason.attemptId||!reason.status||reason.status>=500)setPayment({id:reason.attemptId||attempt.current,status:'unknown',amount:context?.amount});
      else lastBody.current=null;}}
    finally{lock.current=false;if(alive.current)setBusy(false);}
  }
  async function check(){
    if(lock.current||!payment?.id)return;lock.current=true;setBusy(true);
    try{accept((await request(`/api/v1/mercadopago/monthly/status/${payment.id}`)).payment);}
    catch(reason:any){if(alive.current)setError(reason.message);}
    finally{lock.current=false;if(alive.current)setBusy(false);}
  }
  async function chooseAgain(){
    setError('');setBusy(true);
    try{const next=await request(`/api/v1/mercadopago/monthly/context?tenant_id=${encodeURIComponent(p.tenantId)}&debt_id=${encodeURIComponent(p.debt.id)}`);
      if(alive.current){lastBody.current=null;attempt.current=crypto.randomUUID();setContext(next);setPayment(next.payment||null);}}
    catch(reason:any){if(alive.current)setError(reason.message);}
    finally{if(alive.current)setBusy(false);}
  }
  useEffect(()=>{
    if(!payment?.id||!['creating','unknown','pending','in_process','authorized','in_mediation'].includes(payment.status))return;
    const timer=setInterval(()=>{if(!document.hidden)void check();},8000);return ()=>clearInterval(timer);
  },[payment?.id,payment?.status]);
  useEffect(()=>{
    if(method!=='card'||!context?.publicKey||payment)return;
    let stopped=false,brick:any;setCardLoading(true);setCardError('');
    void sdk().then(async MercadoPago=>{
      if(stopped)return;
      const client=new MercadoPago(context.publicKey,{locale:'pt-BR'});
      brick=await client.bricks().create('cardPayment',mountId.current,{
        initialization:{amount:context.amount,payer:{...(payEmail?{email:payEmail}:{}),...(payCpf?{identification:{type:'CPF',number:payCpf}}:{})}},
        customization:{
          paymentMethods:{types:{excluded:['debit_card','prepaid_card']},minInstallments:1,maxInstallments:1},
          visual:{
            hideFormTitle:true,
            texts:{cardholderName:{label:'Nome no cartão'},emailSectionTitle:'Contato'},
            style:{theme:'default',customVariables:{
              baseColor:'#255744',borderRadiusMedium:'8px',borderRadiusLarge:'10px',
              formPadding:'0px',inputVerticalPadding:'8px',inputHorizontalPadding:'10px',
              fontSizeSmall:'12px',fontSizeMedium:'14px',fontSizeLarge:'16px',
            }},
          },
        },
        callbacks:{onReady:()=>{if(!stopped)setCardLoading(false);},onSubmit:(data:any)=>submit(data),onError:()=>{if(!stopped){setCardLoading(false);setCardError('Não foi possível abrir o formulário do cartão. Tente novamente ou escolha Pix.');}}}
      });
      if(stopped)await brick.unmount();
    }).catch(reason=>{if(!stopped){setCardLoading(false);setCardError(reason.message);}});
    return ()=>{stopped=true;void brick?.unmount();};
  },[method,context,payment?.id,cardRetry]);
  useEffect(()=>{
    if(!payment?.challenge||!payment.providerId||!context?.publicKey)return;
    let stopped=false,brick:any;
    void sdk().then(async MercadoPago=>{
      if(stopped)return;
      brick=await new MercadoPago(context.publicKey,{locale:'pt-BR'}).bricks().create('statusScreen',challengeId.current,{
        initialization:{paymentId:payment.providerId,additionalInfo:payment.challenge},
        callbacks:{onReady:()=>{},onError:()=>{if(!stopped)setError('Não foi possível abrir a autenticação do banco. Consulte a confirmação antes de tentar novamente.');}}
      });
      if(stopped)await brick.unmount();
    }).catch(reason=>{if(!stopped)setError(reason.message);});
    return ()=>{stopped=true;void brick?.unmount();};
  },[payment?.providerId,!!payment?.challenge,context?.publicKey]);
  const amount=Number(payment?.amount??context?.amount??0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const description=(p.debt.descricao?.replace(/\s*\(ID:[^)]*\)/gi,'')||'Contribuição da casa').replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g,'$3/$2/$1');
  function chooseMethod(next:string){if(next!==method){setMethod(next);setError('');setNotice('');}}
  const statusText=payment?.confirmed?'Pagamento confirmado. Sua mensalidade foi baixada automaticamente.':payment?.needsReview?'O pagamento precisa de conciliação pela zeladoria.':
    payment?.status==='rejected'?'Pagamento recusado. Você pode tentar outra forma de pagamento.':payment?.status==='cancelled'?'Cobrança cancelada ou expirada.':
    ['refunded','charged_back'].includes(payment?.status)?'Pagamento estornado ou contestado. Fale com a zeladoria.':'Aguardando confirmação do pagamento.';
  return <dialog ref={dialog} className="axe-mp-dialog" aria-labelledby={`${mountId.current}-title`} onCancel={p.onClose} onClick={event=>{if(event.target===event.currentTarget){const rect=event.currentTarget.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)p.onClose();}}}>
    <header className="axe-mp-header"><h2 id={`${mountId.current}-title`}>Pagar mensalidade</h2><button type="button" aria-label="Fechar pagamento" onClick={p.onClose}><X size={19}/></button></header>
    <div className="axe-mp-content"><div className="axe-mp-summary"><p>{description}</p><strong className="axe-mp-amount">{context?amount:'Consultando…'}</strong></div>
      {error&&<p className="axe-mp-error" role="alert">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
      {payment?<section aria-live="polite"><p>{statusText}</p>
        {payment.challenge&&<><p>Conclua a autenticação solicitada pelo banco para continuar.</p><div id={challengeId.current}/></>}
        {payment.method==='pix'&&payment.pixCode&&!payment.confirmed&&payment.status==='pending'&&<>
          {payment.pixImage&&<img className="axe-mp-qr" src={`data:image/png;base64,${payment.pixImage}`} alt="QR Code Pix desta mensalidade"/>}
          <p>Escaneie ou copie o código e autorize o Pix no aplicativo do seu banco.</p>
          <textarea readOnly aria-label="Código Pix copia e cola" value={payment.pixCode}/>
          <button type="button" className="axe-mp-button" onClick={()=>void navigator.clipboard.writeText(payment.pixCode).then(()=>setNotice('Código Pix copiado.')).catch(()=>setNotice('Selecione e copie o código acima.'))}>Copiar código Pix</button>
          {payment.expiresAt&&<small>Válido até {new Date(payment.expiresAt).toLocaleString('pt-BR')}.</small>}
        </>}
        {!payment.confirmed&&<button type="button" className="axe-mp-button secondary" disabled={busy} onClick={()=>void check()}>{busy?'Consultando…':'Consultar confirmação'}</button>}
        {['unknown','creating'].includes(payment.status)&&lastBody.current&&<button type="button" className="axe-mp-button secondary" disabled={busy} onClick={()=>void submit(lastBody.current.form)}>Retomar esta tentativa</button>}
        {['rejected','cancelled'].includes(payment.status)&&<button type="button" className="axe-mp-button" disabled={busy} onClick={()=>void chooseAgain()}>Escolher outra forma</button>}
      </section>:context&&<>
        <div className="axe-mp-methods" role="group" aria-label="Forma de pagamento"><button type="button" aria-pressed={method==='pix'} disabled={busy} onClick={()=>chooseMethod('pix')}><QrCode size={16}/>Pix</button><button type="button" aria-pressed={method==='card'} disabled={busy} onClick={()=>chooseMethod('card')}><CreditCard size={16}/>Cartão de crédito</button></div>
        {method==='pix'?<form className="axe-mp-pix-form" onSubmit={event=>{event.preventDefault();void submit({payer:{email:payEmail,identification:{type:'CPF',number:payCpf}}});}}>
          {editPayer?<>
            <label>E-mail para o pagamento<input name="email" type="email" autoComplete="email" required value={payEmail} onChange={event=>setPayEmail(event.target.value)} disabled={busy}/></label>
            <label>CPF do pagador<input name="cpf" inputMode="numeric" autoComplete="off" required maxLength={14} value={payCpf} onChange={event=>setPayCpf(event.target.value)} disabled={busy}/></label>
          </>:<div className="axe-mp-payer"><p>Dados do seu cadastro preenchidos.</p><small>{payEmail.replace(/^(.{1,2})[^@]*@/,'$1•••@')} · CPF •••.•••.•••-{payCpf.slice(-2)}</small><button type="button" disabled={busy} onClick={()=>setEditPayer(true)}>Alterar pagador</button></div>}
          <button className="axe-mp-button axe-mp-submit" type="submit" disabled={busy}><QrCode size={18}/>{busy?'Gerando cobrança…':'Gerar Pix'}</button>
        </form>:<section className="axe-mp-card" aria-label="Dados do cartão">
          {cardLoading&&<p className="axe-mp-loading" role="status"><LockKeyhole size={18}/>Carregando formulário seguro…</p>}
          {cardError&&<div className="axe-mp-error" role="alert"><p>{cardError}</p><button type="button" className="axe-mp-button secondary" onClick={()=>setCardRetry(value=>value+1)}><RefreshCw size={16}/>Tentar novamente</button></div>}
          <div id={mountId.current} aria-busy={busy||cardLoading}/>
        </section>}
      </>}
    </div>
    <footer className="axe-mp-security"><span>Processado por</span><MercadoPagoBrand/></footer>
  </dialog>;
}
