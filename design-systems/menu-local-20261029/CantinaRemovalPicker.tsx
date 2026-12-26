import {Trash2,ChevronRight} from 'lucide-react';
import {WorkflowDialog} from './WorkflowUI';
import {cantinaDate,consumptionTotal,type Consumption} from './cantina';
import {financialMoney as money} from './finance';

export default function CantinaRemovalPicker({sales,onClose,onSelect}:{sales:Consumption[]|null;onClose:()=>void;onSelect:(sale:Consumption)=>void}){
 return <WorkflowDialog open={!!sales} onOpenChange={open=>{if(!open)onClose();}} title="Qual lançamento deseja remover?" description="Escolha uma comanda. Você poderá conferir e informar o motivo antes de confirmar a remoção." contentClassName="cantina-removal-picker">
  <div className="cantina-removal-choices">{sales&&[...sales].sort((a,b)=>b.createdAt-a.createdAt).map(sale=><button type="button" key={sale.id} className="cantina-removal-choice" onClick={()=>onSelect(sale)}>
   <Trash2 size={18} aria-hidden="true"/>
   <span><strong>{cantinaDate(sale.createdAt)}</strong><small>{sale.lines.map(line=>`${line.quantity}× ${line.name}`).join(' · ')}</small><small>{sale.settled?'Quitada':'Em aberto'}</small></span>
   <span className="cantina-removal-value"><strong>{money(consumptionTotal(sale))}</strong><small>Selecionar<ChevronRight size={14} aria-hidden="true"/></small></span>
  </button>)}</div>
 </WorkflowDialog>;
}
