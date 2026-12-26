import * as Dialog from '@radix-ui/react-dialog';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Flame,X} from 'lucide-react';
import {request,previewSession} from './remote/session';
import type {DemoGira} from './giras';
import {giraTimestamp} from './giras';
import './preceito-dialog.css';

type Person={id:string;nome:string;cargo?:string;status?:string};
type Cycle={id:string;titulo:string;orientacoes?:string;motivo?:string;inicio_em:string;fim_em:string;status:string;publico_alvo:string;counts?:{total:number;cientes:number};participantes?:{id:string;status:string;filho?:Person}[]};
type Options={children:Person[];cargos:string[];fundamentos:{id:string;titulo:string}[]};
const localDate=(date:Date)=>{const adjusted=new Date(date);adjusted.setMinutes(adjusted.getMinutes()-adjusted.getTimezoneOffset());return adjusted.toISOString().slice(0,16);};
const initialForm=(gira?:DemoGira)=>({titulo:gira?'Preceito · '+gira.title:'',motivo:gira?'Preparação para '+gira.title:'',orientacoes:gira?.instructions||'',inicio_em:localDate(new Date()),fim_em:localDate(gira?new Date(giraTimestamp(gira)):new Date(Date.now()+3*86400000)),publico_alvo:'corrente',cargos_alvo:[] as string[],filhos_alvo:[] as string[],filhos_excluidos:[] as string[],fundamento_id:''});
const period=(date:string)=>new Intl.DateTimeFormat('pt-BR',{dateStyle:'long',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date(date));
const toggle=(values:string[],id:string)=>values.includes(id)?values.filter(value=>value!==id):[...values,id];

export default function PreceitoDialog({open,onOpenChange,activeId,gira,canManage,onSaved}:{open:boolean;onOpenChange:(open:boolean)=>void;activeId?:string|null;gira?:DemoGira;canManage:boolean;onSaved:(cycle:Cycle)=>void}){
 const [form,setForm]=useState(()=>initialForm(gira)),[options,setOptions]=useState<Options>({children:[],cargos:[],fundamentos:[]}),[detail,setDetail]=useState<Cycle|null>(null),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[retry,setRetry]=useState(0),[ending,setEnding]=useState(false);
 const lock=useRef(false),generation=useRef(0);
 useEffect(()=>{
  if(!open)return;
  const turn=++generation.current,scope=previewSession(),valid=()=>generation.current===turn&&previewSession().tenantId===scope.tenantId&&previewSession().userId===scope.userId;
  setForm(initialForm(gira));setDetail(null);setEnding(false);setError('');setLoading(true);
  const path=activeId?'/api/v1/preceitos/'+encodeURIComponent(activeId):'/api/v1/preceitos/options';
  void request(path+'?tenantId='+encodeURIComponent(scope.tenantId)).then(result=>{
   if(!valid())return;
   if(activeId){if(!result.data?.id)throw Error('O servidor não retornou o ciclo.');setDetail(result.data);}
   else {if(!Array.isArray(result.children))throw Error('Não foi possível consultar a corrente.');setOptions({children:result.children,cargos:result.cargos||[],fundamentos:result.fundamentos||[]});}
  }).catch(reason=>{if(valid())setError(reason instanceof Error?reason.message:'Não foi possível abrir a configuração.');}).finally(()=>{if(valid())setLoading(false);});
  return()=>{generation.current++;};
 },[open,activeId,gira?.id,retry]);
 const activePeople=options.children.filter(person=>!person.status||['ativo','active'].includes(person.status.toLowerCase()));
 const selected=activePeople.filter(person=>!form.filhos_excluidos.includes(person.id)&&(form.publico_alvo==='corrente'||form.publico_alvo==='cargo'&&form.cargos_alvo.includes(person.cargo||'')||form.publico_alvo==='individual'&&form.filhos_alvo.includes(person.id)));
 async function save(event:FormEvent){
  event.preventDefault();if(lock.current||!canManage||loading)return;
  const scope=previewSession(),turn=generation.current;setError('');
  if(!detail){
   if(form.titulo.trim().length<3||form.orientacoes.trim().length<3){setError('Informe um título e as orientações com pelo menos 3 caracteres.');return;}
   const start=new Date(form.inicio_em),end=new Date(form.fim_em);
   if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||end<=start||end.getTime()<=Date.now()){setError('Informe um período válido, com término futuro e posterior ao início.');return;}
   if(!selected.length){setError('Selecione ao menos uma pessoa ativa para este ciclo.');return;}
  }
  lock.current=true;setBusy(true);
  try{
   const result=detail?await request('/api/v1/preceitos/'+encodeURIComponent(detail.id)+'/status','PATCH',{tenantId:scope.tenantId,status:'encerrado'}):await request('/api/v1/preceitos','POST',{...form,titulo:form.titulo.trim(),orientacoes:form.orientacoes.trim(),tenantId:scope.tenantId,tipo:form.publico_alvo==='corrente'?'coletivo':'restrito',status:'ativo',inicio_em:new Date(form.inicio_em).toISOString(),fim_em:new Date(form.fim_em).toISOString()});
   if(!result.data?.id)throw Error('O servidor não confirmou a alteração. Confira o ciclo antes de repetir.');
   if(generation.current!==turn||previewSession().tenantId!==scope.tenantId||previewSession().userId!==scope.userId)return;
   onSaved(detail?{...detail,status:'encerrado'}:result.data);onOpenChange(false);
  }catch(reason){if(generation.current===turn)setError(reason instanceof Error?reason.message:'Não foi possível confirmar o ciclo.');}
  finally{lock.current=false;setBusy(false);}
 }
 return <Dialog.Root open={open} onOpenChange={value=>{if(!lock.current)onOpenChange(value);}}><Dialog.Portal><Dialog.Overlay className="dialog-overlay"/><Dialog.Content className="dialog pc-dialog" onEscapeKeyDown={event=>{if(busy)event.preventDefault();}} onInteractOutside={event=>{if(busy)event.preventDefault();}}>
  <div className="dialog-heading"><Dialog.Title>{activeId?'Preceito ativo':'Configurar preceito'}</Dialog.Title><Dialog.Close asChild><button className="icon-button" aria-label="Fechar preceito" disabled={busy}><X size={21}/></button></Dialog.Close></div>
  <Dialog.Description>{activeId?'Consulte as orientações e o acompanhamento do ciclo.':'Defina os cuidados, o período e quem participará. Não é necessário ter uma gira agendada.'}</Dialog.Description>
  {loading?<p role="status">Carregando configuração…</p>:<form onSubmit={save} className="pc-form">
   {detail?<><div className="preceito-summary"><Flame size={28}/><div><strong>{detail.titulo}</strong><span>{period(detail.inicio_em)} até {period(detail.fim_em)}</span></div></div>{detail.motivo&&<p>{detail.motivo}</p>}<h3>Orientações</h3><p className="pc-instructions">{detail.orientacoes}</p><p>{detail.counts?.cientes||0} de {detail.counts?.total||0} participantes cientes.</p><ul className="pc-participants">{detail.participantes?.map(person=><li key={person.id}><span>{person.filho?.nome||'Membro'}</span><small>{({pendente:'Pendente',ciente:'Ciente',dispensado:'Dispensado',orientacao_solicitada:'Pediu orientação'} as Record<string,string>)[person.status]||person.status}</small></li>)}</ul>{canManage&&(ending?<p role="alert">Confirme o encerramento para finalizar este ciclo.</p>:<button className="button secondary" type="button" onClick={()=>setEnding(true)}>Encerrar ciclo</button>)}</>:
   !error||options.children.length?<><div className="pc-grid"><label className="pc-wide">Título do preceito *<input required minLength={3} maxLength={140} value={form.titulo} onChange={event=>setForm({...form,titulo:event.target.value})}/></label><label className="pc-wide">Motivo (opcional)<input maxLength={500} value={form.motivo} onChange={event=>setForm({...form,motivo:event.target.value})}/></label><label className="pc-wide">Orientações para os participantes *<textarea required minLength={3} rows={4} value={form.orientacoes} onChange={event=>setForm({...form,orientacoes:event.target.value})}/></label><label>Início *<input type="datetime-local" required value={form.inicio_em} onChange={event=>setForm({...form,inicio_em:event.target.value})}/></label><label>Término *<input type="datetime-local" required value={form.fim_em} onChange={event=>setForm({...form,fim_em:event.target.value})}/></label><label className="pc-wide">Público-alvo<select value={form.publico_alvo} onChange={event=>setForm({...form,publico_alvo:event.target.value})}><option value="corrente">Toda a corrente</option><option value="cargo">Por cargo / função</option><option value="individual">Pessoas selecionadas</option></select></label>{options.fundamentos.length>0&&<label className="pc-wide">Fundamento vinculado (opcional)<select value={form.fundamento_id} onChange={event=>setForm({...form,fundamento_id:event.target.value})}><option value="">Sem vínculo</option>{options.fundamentos.map(item=><option key={item.id} value={item.id}>{item.titulo}</option>)}</select></label>}</div>
    {form.publico_alvo==='cargo'&&<fieldset className="pc-options"><legend>Selecione as funções</legend>{options.cargos.length?options.cargos.map(role=><label key={role}><input type="checkbox" checked={form.cargos_alvo.includes(role)} onChange={()=>setForm({...form,cargos_alvo:toggle(form.cargos_alvo,role)})}/>{role}</label>):<p>Nenhuma função cadastrada na corrente.</p>}</fieldset>}
    <fieldset className="pc-options"><legend>{form.publico_alvo==='individual'?'Selecione os participantes':'Dispensar pessoas deste ciclo (opcional)'}</legend>{activePeople.map(person=><label key={person.id}><input type="checkbox" checked={(form.publico_alvo==='individual'?form.filhos_alvo:form.filhos_excluidos).includes(person.id)} onChange={()=>setForm({...form,...(form.publico_alvo==='individual'?{filhos_alvo:toggle(form.filhos_alvo,person.id)}:{filhos_excluidos:toggle(form.filhos_excluidos,person.id)})})}/>{person.nome}</label>)}{!activePeople.length&&<p>Cadastre uma pessoa ativa na corrente para ativar um ciclo.</p>}</fieldset><p className="pc-count">{selected.length} {selected.length===1?'pessoa selecionada':'pessoas selecionadas'}</p></>:null}
   {error&&<p className="pc-error" role="alert">{error}</p>}
   <div className="pc-footer"><button className="button secondary" type="button" disabled={busy} onClick={()=>onOpenChange(false)}>Fechar</button>{!detail&&error&&!options.children.length?<button className="button" type="button" onClick={()=>setRetry(value=>value+1)}>Tentar novamente</button>:canManage&&(!activeId||ending)&&<button className="button" type="submit" disabled={busy||!!activeId&&!detail}><Flame size={17}/>{busy?'Salvando…':detail?'Confirmar encerramento':'Ativar preceito'}</button>}</div>
  </form>}
 </Dialog.Content></Dialog.Portal></Dialog.Root>;
}
