import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { AlertCircle, ArrowRight, Check, CheckCircle2, Copy, CreditCard, LoaderCircle, LockKeyhole, LogOut, MessageCircle, QrCode, RefreshCw, ShieldCheck } from 'lucide-react';
import { performFastLogout } from '../lib/logout';
import { DeleteAccountModal } from './account/DeleteAccountModal';
import { useSubscriptionRenewal } from '../hooks/useSubscriptionRenewal';
import './subscription-lock.css';

type Props = { plan?: string; subscriptionStatus?: string; session?: Session | null; onAccessRestored?: () => void | Promise<void> };

export default function SubscriptionLock({ plan, subscriptionStatus, session, onAccessRestored }: Props) {
  const payment = useSubscriptionRenewal(session,onAccessRestored);
  const {phase,charge,context,error,notice}=payment;
  const [copied,setCopied]=useState(false),[copyError,setCopyError]=useState(''),[loggingOut,setLoggingOut]=useState(false),[deleteOpen,setDeleteOpen]=useState(false);
  const pending=subscriptionStatus==='pending';
  useEffect(()=>{setCopied(false);setCopyError('');},[charge?.txid]);
  useEffect(()=>{if(!copied)return;const timer=window.setTimeout(()=>setCopied(false),2500);return()=>window.clearTimeout(timer);},[copied]);
  useEffect(()=>{if(phase!=='active'||onAccessRestored)return;const timer=window.setTimeout(()=>window.location.assign('/dashboard'),1400);return()=>window.clearTimeout(timer);},[phase,onAccessRestored]);
  async function copy(){if(!charge)return;try{await navigator.clipboard.writeText(charge.copyPaste);setCopied(true);setCopyError('');}catch{setCopyError('Não foi possível copiar automaticamente. Selecione o código abaixo e copie pelo seu dispositivo.');}}
  function logout(){if(loggingOut)return;setLoggingOut(true);void performFastLogout();}
  const sessionLost=phase==='session';
  return <div className="subscription-lock-page"><div className="sl-shell">
    <header className="sl-header"><a className="sl-brand" href="/" aria-label="AxéCloud, página inicial"><img src="/axecloud-trident.png" alt="" width={28} height={36}/><span>Axé<span>Cloud</span></span></a><button className="sl-header-exit" type="button" disabled={loggingOut} onClick={logout}><LogOut size={16}/>{loggingOut?'Saindo…':'Sair da conta'}</button></header>
    <main className="sl-layout"><section className="sl-intro" aria-labelledby="sl-title"><span className="sl-intro-icon"><LockKeyhole size={27}/></span><span className="sl-tag">{pending?'Primeiro pagamento':'Renovação da assinatura'}</span><h1 id="sl-title">{pending?'Falta pouco para começar.':'Renove o acesso à sua casa.'}</h1><p className="sl-description">{pending?'Confirme o pagamento da assinatura para acessar o painel da sua casa.':'Sua assinatura venceu e o acesso ao painel está pausado. Renove pelo Pix para continuar de onde parou.'}</p>
      <div className="sl-summary"><div><span>{context.house||'Assinatura AxéCloud'}</span><strong>{plan?`Plano ${plan.charAt(0).toUpperCase()+plan.slice(1)}`:'Plano da casa'}</strong></div><div className="sl-price"><strong>{context.amount||'—'}</strong><span>{context.amount?(context.cycle==='annual'?'por ano':'por mês'):phase==='loading'?'Consultando valor':sessionLost?'Entre para consultar':'Valor indisponível'}</span></div></div>
      <div className="sl-reassurance"><ShieldCheck size={20}/><p>Seu histórico permanece guardado. O painel é liberado assim que o pagamento e a assinatura forem confirmados.</p></div>
      <a className="sl-support" href="/?contato=1"><MessageCircle size={17}/><span>Precisa de ajuda?<strong>Fale com o suporte</strong></span><ArrowRight size={17}/></a>
    </section>
    <section className="sl-payment" aria-labelledby="sl-payment-title" aria-busy={phase==='loading'}>
      <header className="sl-payment-heading"><span className="sl-payment-icon"><QrCode size={22}/></span><div><h2 id="sl-payment-title">{phase==='active'?'Acesso liberado':sessionLost?'Entre novamente':'Renovar com Pix'}</h2><p>{sessionLost?'Recupere sua sessão para continuar com segurança.':'Pague pelo aplicativo do seu banco.'}</p></div></header>
      <div aria-live="polite" aria-atomic="true">
        {phase==='loading'&&<div className="sl-state"><LoaderCircle className="sl-spin" size={28}/><h3>Consultando sua assinatura</h3><p>Aguarde enquanto consultamos os dados do pagamento.</p></div>}
        {phase==='active'&&<div className="sl-state sl-confirmed"><CheckCircle2 size={42}/><h3>Sua casa já pode continuar.</h3><p>A assinatura está ativa. Você pode voltar ao painel.</p><a className="sl-button" href="/dashboard">Acessar painel<ArrowRight size={17}/></a></div>}
        {phase==='confirming'&&<div className="sl-state sl-confirmed"><CheckCircle2 size={38}/><h3>Pagamento confirmado</h3><p>Estamos confirmando a liberação da assinatura. Esta tela será atualizada automaticamente.</p><LoaderCircle className="sl-spin" size={22}/><button className="sl-button sl-secondary" type="button" disabled={payment.checking} onClick={()=>void payment.check()}>Verificar liberação</button></div>}
      </div>
      {error&&phase!=='active'&&<div className="sl-alert" role="alert"><AlertCircle size={18}/><span>{error}</span></div>}
      {phase==='idle'&&<div className="sl-state"><QrCode size={30}/><h3>Renove quando estiver pronto</h3><p>Gere o código quando for pagar. Abrir esta tela não cria uma cobrança.</p><button className="sl-button" type="button" onClick={payment.retry}><QrCode size={17}/>Gerar Pix</button><button className="sl-button sl-secondary" type="button" disabled={payment.checking} onClick={()=>void payment.check()}>{payment.checking?'Consultando pagamento…':'Já paguei, verificar pagamento'}</button></div>}
      {phase==='ready'&&charge&&<div className="sl-pix"><p className="sl-instruction">Escaneie o QR Code ou use o Pix copia e cola.</p>{charge.qrCodeDataUrl&&<div className="sl-qr"><img src={charge.qrCodeDataUrl} alt="QR Code Pix para renovar a assinatura" width={220} height={220}/></div>}<button className="sl-button" type="button" onClick={()=>void copy()}>{copied?<Check size={17}/>:<Copy size={17}/>} {copied?'Código copiado':'Copiar código Pix'}</button><label className="sl-code-label" htmlFor="sl-pix-code">Pix copia e cola</label><textarea id="sl-pix-code" className="sl-code" value={charge.copyPaste} readOnly rows={2} onFocus={event=>event.currentTarget.select()}/>{copyError&&<p className="sl-notice" role="status">{copyError}</p>}<div className="sl-waiting"><span aria-hidden="true"/>Aguardando confirmação do pagamento</div><button className="sl-button sl-secondary" type="button" disabled={payment.checking} onClick={()=>void payment.check()}>{payment.checking?<LoaderCircle className="sl-spin" size={16}/>:<RefreshCw size={16}/>} {payment.checking?'Consultando pagamento…':'Já paguei, verificar pagamento'}</button><button className="sl-text-button" type="button" onClick={payment.retry}>Consultar ou gerar Pix novamente</button></div>}
      {phase==='unavailable'&&<div className="sl-state"><CreditCard size={30}/><h3>Pix indisponível no momento</h3><p>Tente novamente em instantes ou fale com o suporte para regularizar sua assinatura.</p></div>}
      {phase==='expired'&&<div className="sl-state"><QrCode size={30}/><h3>Este Pix não está mais disponível</h3><p>Solicite um código válido para continuar com o pagamento.</p></div>}
      {['error','unavailable','expired'].includes(phase)&&<button className="sl-button" type="button" onClick={payment.retry}><RefreshCw size={17}/>{phase==='expired'?'Gerar Pix':'Tentar novamente'}</button>}
      {sessionLost&&<button className="sl-button" type="button" disabled={loggingOut} onClick={logout}><LogOut size={17}/>{loggingOut?'Abrindo acesso…':'Fazer login novamente'}</button>}
      {notice&&<p className="sl-notice" role="status">{notice}</p>}
      <footer className="sl-payment-footer"><ShieldCheck size={15}/><span>Pagamento seguro via Efí. Valor confirmado pelo sistema.</span></footer>
    </section></main>
    <footer className="sl-footer"><span>AxéCloud · Um novo cuidado com a sua rotina.</span><button type="button" onClick={()=>setDeleteOpen(true)} disabled={sessionLost||!context.email}>Quero encerrar minha conta</button></footer>
  </div><DeleteAccountModal open={deleteOpen} onOpenChange={setDeleteOpen} userEmail={context.email}/></div>;
}
