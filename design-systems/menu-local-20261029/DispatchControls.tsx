import {Fragment,useEffect,useState,type ReactNode} from 'react';
import {MessageCircle} from 'lucide-react';
import {WorkflowDialog} from './WorkflowUI';
import {supabase} from '../../src/lib/supabase';
import {previewSession} from './remote/session';
import {refreshResource} from './remote/runtime';
import {normalizeDispatchPreferences,type DispatchKey,type DispatchPreferences} from '../../lib/tenantDispatchPolicy';
import './dispatch-controls.css';
const fields:Array<[DispatchKey,string]>=[['notifAcesso','Dados de acesso dos membros'],['notifGiras','Lembretes de giras'],['notifFinanceiro','Lembrete de mensalidade'],['notifCantina','Pendências da cantina'],['notifComunicados','Comunicados'],['notifComprovantes','Avisos de comprovante de mensalidade']];
const routes:Record<string,DispatchKey>={children:'notifAcesso',calendar:'notifGiras','financial-mensalidades':'notifFinanceiro','financial-configs':'notifFinanceiro','financial-cantina':'notifCantina',mural:'notifComunicados'};
export default function DispatchControls({route,variant='inline',scheduleControls}:{route:string;variant?:'inline'|'action';scheduleControls?:ReactNode}){
 const [open,setOpen]=useState(false);
 const scope=previewSession(),owner=scope.profile?.is_co_admin!==true,key=routes[route],all=route==='settings',needed=owner&&(all||!!key),cadence=['financial-mensalidades','financial-configs'].includes(route);
 const [prefs,setPrefs]=useState<DispatchPreferences|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[feedback,setFeedback]=useState('');
 useEffect(()=>{let alive=true;if(!needed)return;setPrefs(null);setError('');const read=async()=>{const r=await supabase.rpc('piloto_ler_disparos',{p_tenant:scope.tenantId});if(!alive)return;if(r.error)setError('Não foi possível consultar as preferências dos disparos. Atualize a página para tentar novamente.');else setPrefs(normalizeDispatchPreferences({preferences:r.data}));};void read();const update=(event:Event)=>{const detail=(event as CustomEvent).detail;if(detail?.tenant===scope.tenantId)setPrefs(detail.preferences);};window.addEventListener('axecloud:dispatch-preferences-updated',update);return()=>{alive=false;window.removeEventListener('axecloud:dispatch-preferences-updated',update);};},[scope.tenantId,needed]);
 async function save(patch:Partial<DispatchPreferences>){if(!prefs||busy)return;setBusy(true);setError('');setFeedback('');try{const before=Object.fromEntries(Object.keys(patch).map(k=>[k,(prefs as any)[k]]));const r=await supabase.rpc('piloto_configurar_disparos',{p_tenant:scope.tenantId,p_patch:patch,p_antes:before});if(r.error)throw r.error;const saved=normalizeDispatchPreferences({preferences:r.data});setPrefs(saved);window.dispatchEvent(new CustomEvent('axecloud:dispatch-preferences-updated',{detail:{tenant:scope.tenantId,preferences:saved}}));setFeedback('Preferência salva. Os próximos envios seguem esta configuração.');void refreshResource('account').catch(()=>{});}catch(reason){setError(reason instanceof Error?reason.message:String((reason as any)?.message||'Não foi possível salvar. Atualize a página antes de tentar novamente.'));}finally{setBusy(false);}}
 if(!needed)return null;
 const shown=all?fields:fields.filter(([field])=>field===key||['financial-mensalidades','financial-configs'].includes(route)&&field==='notifComprovantes');
 const panel=<section className={`dispatch-controls ${all?'dispatch-settings':''}`} aria-label={all?'Controle dos disparos por módulo':'Disparos deste módulo'} aria-busy={busy}>
  {variant==='inline'&&<div className="dispatch-controls-heading"><div><h3>{all?'Avisos automáticos':'Disparos pelo WhatsApp'}</h3><p>Ative os avisos que deseja enviar. As alterações são salvas automaticamente. Mensagens já enviadas não podem ser recolhidas.</p></div></div>}
  {!prefs&&!error&&<p role="status">Consultando preferências…</p>}
  {prefs&&<>
   {all&&<label className="dispatch-control-row dispatch-master"><span><strong>Permitir os disparos da casa</strong><small>Desativar pausa os avisos de todos os módulos abaixo.</small></span><input type="checkbox" role="switch" aria-label="Permitir os disparos da casa" checked={prefs.enviosAtivos} disabled={busy} onChange={e=>void save({enviosAtivos:e.target.checked})}/></label>}
   {!prefs.enviosAtivos&&<p className="dispatch-control-note">Os disparos estão pausados na configuração geral do WhatsApp.</p>}
   {shown.map(([field,label])=><Fragment key={field}><label className="dispatch-control-row whats-setting"><span><strong>{label}</strong><small>{field==='notifAcesso'?'Inclui o envio automático das instruções de login ao cadastrar um membro.':field==='notifComprovantes'?'Depende também dos disparos de mensalidade estarem permitidos.':prefs[field]&&prefs.enviosAtivos?'Disparos permitidos':'Disparos desativados'}</small></span><input type="checkbox" role="switch" aria-label={'Disparos de '+label} checked={prefs.enviosAtivos&&(prefs[field]===true)&&(field!=='notifComprovantes'||prefs.notifFinanceiro)} disabled={busy||!prefs.enviosAtivos||field==='notifComprovantes'&&!prefs.notifFinanceiro} onChange={e=>void save({[field]:e.target.checked})}/></label>{field==='notifGiras'&&scheduleControls}</Fragment>)}
   {cadence&&<fieldset className="dispatch-cadence" disabled={busy||!prefs.enviosAtivos||!prefs.notifFinanceiro}><legend>Frequência dos lembretes de mensalidade</legend><p>Os lembretes são enviados somente para mensalidades em aberto, sem comprovante aguardando análise. Desativar os envios não remove as cobranças.</p>{(['monthlyBeforePerWeek','monthlyAfterPerWeek'] as const).map(field=><label key={field}>{field==='monthlyBeforePerWeek'?'Até o vencimento':'Depois do vencimento'}<select value={prefs[field]} aria-label={field==='monthlyBeforePerWeek'?'Lembretes até o vencimento':'Lembretes depois do vencimento'} onChange={e=>void save({[field]:Number(e.target.value),monthlyCadenceConfigured:true})}><option value={0}>Desativar neste período</option><option value={1}>1 disparo por semana</option><option value={2}>2 disparos por semana</option><option value={3}>3 disparos por semana</option></select></label>)}<small>Até o vencimento, os avisos seguem a data da cobrança. Depois, começam no dia seguinte ao vencimento, distribuídos durante a semana. Cada membro recebe no máximo um aviso de mensalidade por dia.</small></fieldset>}
   {all&&<p className="dispatch-control-note">Códigos de recuperação de senha solicitados pelo usuário e respostas aos botões já recebidos continuam disponíveis.</p>}
  </>}
  {error&&<p className="dispatch-control-error" role="alert">{error}</p>}{feedback&&<p className="dispatch-control-note" role="status">{feedback}</p>}
 </section>;
 if(variant==='inline')return panel;
 const active=!!(prefs&&prefs.enviosAtivos&&prefs[key]===true);
 const status=prefs?(active?'Ativado':'Desativado'):error?'Consultar':'Carregando...';
 return <>
  <div className="dispatch-action">
   <span>Ativar/Desativar Disparos</span>
   <button type="button" className="wf-button secondary dispatch-trigger" data-active={active} aria-label={'Configurar disparos deste módulo: '+status} aria-haspopup="dialog" aria-expanded={open} onClick={()=>setOpen(true)}><MessageCircle size={17} aria-hidden="true"/>{status}</button>
  </div>
  <WorkflowDialog open={open} onOpenChange={setOpen} title={cadence?'Lembretes de mensalidade':'Disparos pelo WhatsApp'} description="Escolha os avisos deste módulo. As preferências são salvas ao alterar cada opção." contentClassName="dispatch-dialog">{panel}</WorkflowDialog>
 </>;
}
