import {useEffect,useRef,useState} from 'react';
import {WorkflowDialog} from './WorkflowUI';
import {consumptionTotal,type Consumption} from './cantina';
import {financialMoney as money} from './finance';
import {cancelCantinaSale} from './remote/cantina';
export default function CancelCantinaDialog({sale,onClose}:{sale:Consumption|null;onClose:()=>void}){
 const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');const request=useRef('');
 useEffect(()=>{if(sale){setReason('');setError('');request.current=crypto.randomUUID();}},[sale?.id]);
 return <WorkflowDialog open={!!sale} onOpenChange={open=>{if(!open&&!busy)onClose();}} contentClassName="cantina-correction-dialog" title="Remover lançamento da cantina" description="Confira a comanda e informe o motivo da correção.">{sale&&<form onSubmit={async event=>{event.preventDefault();if(busy)return;setBusy(true);setError('');try{await cancelCantinaSale(sale,reason,request.current);onClose();}catch(e){setError(String((e as any)?.message||'Não foi possível remover o lançamento.'));}finally{setBusy(false);}}}><p><strong>{sale.memberName||'Venda avulsa'}</strong> · {money(consumptionTotal(sale))}</p><p>{sale.settled?'A comanda está quitada. Remover cancela este registro e ajusta o total recebido no caixa. Não realiza devolução bancária.':'A comanda está em aberto. Remover retira este consumo do saldo da caderneta.'}</p><p>O motivo e o registro original ficam preservados no histórico de auditoria.</p><label className="wf-field">Motivo da correção<textarea required minLength={5} maxLength={500} rows={3} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)} placeholder="Ex.: Lancei esta comanda no membro errado"/></label>{error&&<p className="wf-error" role="alert">{error}</p>}<button type="submit" className="wf-button" disabled={busy}>{busy?'Removendo…':'Confirmar remoção'}</button></form>}</WorkflowDialog>;
}
