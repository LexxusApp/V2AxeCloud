import {useRef,useState} from 'react';
import {Check} from 'lucide-react';
import type {DemoMember} from './MembersPage';
import {WorkflowDialog} from './WorkflowUI';
import {previewSession} from './remote/session';
import {exemptMonthlyMember} from './remote/memberExemption';
import './monthlyExemption.css';

export default function MonthlyExemptionButton({member,onSaved}:{member?:DemoMember;onSaved:(message:string)=>void}){
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const lock=useRef(false),{profile}=previewSession();
  if(!member||(profile?.is_co_admin===true&&profile.permissoes?.members!=='gerenciar'))return null;
  const exempt=member.monthlyExempt===true;
  return <>
    <button type="button" className={'mp-exempt-button'+(exempt?' is-exempt':'')} aria-disabled={exempt} disabled={busy}
      title={exempt?'Este membro já está isento de novas mensalidades.':'Isentar este membro de novas mensalidades'}
      onClick={()=>{if(!exempt&&!lock.current){setError('');setOpen(true);}}}>{exempt&&<Check size={14} aria-hidden="true"/>}Isento</button>
    <WorkflowDialog open={open} onOpenChange={value=>{if(!lock.current)setOpen(value);}} title="Confirmar isenção de mensalidade?" description="O membro ficará isento de novas mensalidades e não receberá lembretes de cobrança.">
      <form className="mp-exempt-form" onSubmit={async event=>{
        event.preventDefault();if(lock.current)return;lock.current=true;setBusy(true);setError('');
        try{await exemptMonthlyMember(member.id);setOpen(false);onSaved(`Isenção confirmada para ${member.name}. Novas mensalidades e lembretes estão desativados.`);}
        catch(reason){setError(reason instanceof Error?reason.message:'Não foi possível confirmar a isenção. Tente novamente.');}
        finally{lock.current=false;setBusy(false);}
      }}>
        <p className="mp-exempt-member"><span>Membro</span><strong>{member.name}</strong></p>
        <p>Os lançamentos já existentes serão mantidos no histórico. Você pode reativar a mensalidade pelo cadastro do membro.</p>
        {error&&<p className="wf-error" role="alert">{error}</p>}
        <div className="wf-confirm-actions"><button type="button" className="wf-button secondary" disabled={busy} onClick={()=>setOpen(false)}>Cancelar</button><button type="submit" className="wf-button" disabled={busy}>{busy?'Confirmando…':'Confirmar isenção'}</button></div>
      </form>
    </WorkflowDialog>
  </>;
}
