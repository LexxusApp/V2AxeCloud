import {useEffect,useRef,useState} from 'react';
import {WorkflowDialog} from './WorkflowUI';
import {monthlyLabel,type MonthlyCharge} from './billing';
import {financialMoney as money} from './finance';
import {cancelMonthlyCharge} from './remote/monthlyCorrection';

export default function CancelMonthlyDialog({charge,onClose,onRemoved}:{charge:MonthlyCharge|null;onClose:()=>void;onRemoved:()=>void}) {
 const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const request=useRef(''),lock=useRef(false);
 useEffect(()=>{if(charge){setReason('');setError('');request.current=crypto.randomUUID();}},[charge?.id]);
 return <WorkflowDialog open={!!charge} onOpenChange={open=>{if(!open&&!lock.current)onClose();}}
  title="Remover mensalidade" description="Confira o lançamento e informe o motivo da correção.">
  {charge&&<form className="mp-cancel-form" onSubmit={async event=>{
   event.preventDefault();if(lock.current)return;lock.current=true;setBusy(true);setError('');
   try{await cancelMonthlyCharge(charge,reason,request.current);onRemoved();onClose();}
   catch(e){setError(String((e as any)?.message||'Não foi possível remover a mensalidade.'));}
   finally{lock.current=false;setBusy(false);}
  }}>
   <div className="wf-confirm-summary"><span>{charge.memberName} · {monthlyLabel(charge.reference)}</span><strong>{money(charge.totalCents)}</strong></div>
   <p>{charge.status==='paid'?'O recebimento deste lançamento será retirado do caixa. A remoção não devolve dinheiro pela conta bancária.':'Esta cobrança será retirada das pendências da casa e do membro.'}</p>
   <p>O lançamento original e o motivo ficam no histórico. A sincronização automática não recriará esta mensalidade nesta competência. Você pode lançar outra com os dados corretos.</p>
   <label className="wf-field">Motivo da correção<textarea required minLength={5} maxLength={500} rows={3} disabled={busy} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Ex.: Lancei o valor errado"/></label>
   {error&&<p className="wf-error" role="alert">{error}</p>}
   <div className="wf-confirm-actions"><button type="button" className="wf-button secondary" disabled={busy} onClick={onClose}>Manter mensalidade</button><button type="submit" className="wf-button" disabled={busy}>{busy?'Removendo…':'Confirmar remoção'}</button></div>
  </form>}
 </WorkflowDialog>;
}
