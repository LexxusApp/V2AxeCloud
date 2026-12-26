import {useState} from 'react';
import type {AccountSetup} from './completion';

export default function GiraScheduleControls({state,onChange}:{state:AccountSetup;onChange:(next:AccountSetup)=>void|Promise<void>}){
  const [giraScheduleSaving,setGiraScheduleSaving]=useState(false),[giraScheduleError,setGiraScheduleError]=useState('');
  const saveGiraSchedule=async(patch:Partial<AccountSetup['whatsapp']>)=>{
    if(giraScheduleSaving)return;
    setGiraScheduleSaving(true);setGiraScheduleError('');
    try{const whatsapp={...state.whatsapp,...patch};await onChange({...state,whatsapp,whatsDraft:{...whatsapp}});}
    catch(reason){setGiraScheduleError(String((reason as any)?.message||'Não foi possível salvar o agendamento das giras.'))}
    finally{setGiraScheduleSaving(false)}
  };
  return <div className="dispatch-gira-schedule" aria-busy={giraScheduleSaving}>
                  <label className="whats-setting"><span><strong>Antecedência do lembrete de gira</strong><small>Primeiro aviso antes do encontro</small></span><select aria-label="Dias antes da gira" value={state.whatsapp.days} disabled={giraScheduleSaving} onChange={e=>void saveGiraSchedule({days:Number(e.target.value)})}>{[1,2,3,4,5,6,7].map(n=><option value={n} key={n}>{n} {n===1?'dia':'dias'}</option>)}</select></label>
                  <label className="whats-setting dispatch-control-row"><span><strong>Avisar no dia da gira</strong><small>Adiciona um aviso no dia, além da antecedência escolhida.</small></span><input type="checkbox" role="switch" aria-label="Avisar no dia da gira" checked={state.whatsapp.sameDay} disabled={giraScheduleSaving} onChange={e=>void saveGiraSchedule({sameDay:e.target.checked})}/></label>
                  {giraScheduleError&&<p className="wf-error" role="alert">{giraScheduleError}</p>}
                </div>;
}
