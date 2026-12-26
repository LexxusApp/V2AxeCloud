import {useEffect,useRef,useState} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {Clock3,Moon,X,ArrowLeft,ArrowRight,ShieldCheck} from 'lucide-react';
import NightModeSky from './NightModeSky';
import {authFetch} from '../lib/authenticatedFetch';
import {nightModeState} from '../../lib/nightMode';
import './nightMode.css';

type Item={id:string;source:string;status:string;availableAt:string};
type Status=ReturnType<typeof nightModeState>&{pendingCount:number;operationCount?:number;items:Item[]};
const label=(source:string)=>({aviso_gira:'Aviso de gira',push:'Notificação do aplicativo',billing:'Aviso financeiro',receipt_review_controls:'Comprovante',receipt_review_media:'Comprovante',transmissao_aviso:'Comunicado',mural_aviso:'Aviso da casa',aniversario:'Aniversário',welcome:'Boas-vindas'}[source]||'Mensagem da casa');
export default function NightModeIndicator({tenantId}:{tenantId:string}){
 const [status,setStatus]=useState<Status>({...nightModeState(),pendingCount:0,items:[]});
 const [open,setOpen]=useState(false),[view,setView]=useState<'info'|'queue'>('info'),[action,setAction]=useState(false),[error,setError]=useState('');
 const notice=useRef(new Set<string>()),generation=useRef(0),refresh=useRef<()=>void>(()=>{});
 useEffect(()=>{
  const controller=new AbortController(),version=++generation.current;let live=true;
  setOpen(false);setStatus({...nightModeState(),pendingCount:0,items:[]});notice.current.clear();
  async function load(operation?:string){
   const response=await authFetch('/api/v1/night-mode/status?tenantId='+encodeURIComponent(tenantId)+(operation?'&operationId='+encodeURIComponent(operation):''),{signal:controller.signal,cache:'no-store'});
   const data=await response.json();if(!response.ok)throw Error(data.error||'Não foi possível consultar a fila.');
   if(live&&version===generation.current){setStatus(data);setError('');}return data as Status;
  }
  refresh.current=()=>{void load().catch(e=>{if(live&&!controller.signal.aborted)setError(e.message);});};
  const queued=async(event:Event)=>{
   const detail=(event as CustomEvent).detail;if(!detail?.id||notice.current.has(detail.id))return;
   notice.current.add(detail.id);
   if(detail.queued){setAction(true);setView('info');setOpen(true);}
   for(let attempt=0;attempt<8&&live;attempt++){
    try{const data=await load(detail.id);if(data.operationCount){if(live){setAction(true);setView('info');setOpen(true);}return;}}catch{if(controller.signal.aborted)return;}
    await new Promise(resolve=>setTimeout(resolve,650));
   }
  };
  const visible=()=>{if(document.visibilityState==='visible')refresh.current();};
  refresh.current();const timer=setInterval(visible,60000);
  window.addEventListener('axecloud:night-operation',queued);document.addEventListener('visibilitychange',visible);
  return()=>{live=false;controller.abort();clearInterval(timer);window.removeEventListener('axecloud:night-operation',queued);document.removeEventListener('visibilitychange',visible);};
 },[tenantId]);
 const active=status.active;
 return <div className={'night-center'+(active?' is-night':' is-day')}>
  <button type="button" className="night-indicator" onClick={()=>{setAction(false);setView('info');setOpen(true);refresh.current();}}
   aria-label={(active?'Modo noturno, envios a partir das 08h':'Envios liberados até as 22h')+(status.pendingCount?', '+status.pendingCount+' envios na fila':'')}>
   <span className="night-indicator-icon" aria-hidden="true"><span/><i/></span>
   <span><strong>{active?'Modo noturno':'Envios liberados'}</strong><small>{active?'Retomada às 08h':'Pausa às 22h'}</small></span>
   {status.pendingCount>0&&<span className="night-count">{status.pendingCount>99?'99+':status.pendingCount}</span>}
  </button>
  <Dialog.Root open={open} onOpenChange={setOpen}><Dialog.Portal><Dialog.Overlay className="night-overlay"/>
   <Dialog.Content className={'night-dialog '+(active?'is-night':'is-day')+(view==='queue'?' is-queue':'')}>
    <Dialog.Close asChild><button type="button" className="night-close" aria-label="Fechar aviso do modo noturno"><X size={21}/></button></Dialog.Close>
    {view==='info'?<>
     <NightModeSky active={active}/>
     <div className="night-dialog-copy">
      <Dialog.Title>{active?'A corrente também merece descansar':'Um cuidado com o descanso da corrente'}</Dialog.Title>
      <Dialog.Description>{active?(action?'Sua ação foi concluída. As mensagens ficaram na fila e começarão a ser enviadas a partir das 08h.':'Os envios da casa estão em pausa. As mensagens ficam guardadas na fila e começam a sair a partir das 08h.'):'Os envios estão liberados. Todos os dias, das 22h às 08h, as mensagens da casa aguardam na fila para respeitar o descanso da corrente.'}</Dialog.Description>
      <p className="night-access"><ShieldCheck size={17}/>Login, verificação de acesso e recuperação de senha continuam disponíveis.</p>
      <p className="night-rule">Este horário é automático e vale para todas as casas.</p>
      <div className="night-dialog-actions"><button type="button" className="night-understood" onClick={()=>setOpen(false)}>Entendi</button><button type="button" className="night-view-queue" onClick={()=>{setView('queue');refresh.current();}}>Ver envios na fila<ArrowRight size={16}/></button></div>
     </div>
    </>:<div className="night-queue">
     <button type="button" className="night-back" onClick={()=>setView('info')}><ArrowLeft size={16}/>Voltar ao aviso</button>
     <Dialog.Title>Envios na fila</Dialog.Title><Dialog.Description>{status.pendingCount} {status.pendingCount===1?'envio aguardando':'envios aguardando'}. {active?'A retomada começa às 08h, no horário de Brasília.':'As mensagens estão sendo liberadas gradualmente.'}</Dialog.Description>
     {error?<div role="alert" className="night-queue-empty"><p>{error}</p><button type="button" onClick={()=>refresh.current()}>Tentar novamente</button></div>:status.items.length?<ol>{status.items.map(item=><li key={item.id}><span className="night-item-icon"><Clock3 size={17}/></span><span><strong>{label(item.source)}</strong><small>{item.status==='processing'?'Em processamento':'Aguardando liberação'}</small></span><time>{new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'}).format(new Date(item.availableAt))}</time></li>)}</ol>:<div className="night-queue-empty"><Moon size={30}/><p>Nenhum envio aguardando neste momento.</p></div>}
    </div>}
   </Dialog.Content></Dialog.Portal></Dialog.Root>
 </div>;
}
