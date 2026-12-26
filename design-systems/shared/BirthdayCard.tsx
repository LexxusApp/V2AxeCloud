import {useCallback,useEffect,useRef,useState} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {ArrowUpRight,Cake,ChevronLeft,ChevronRight,MessageCircle,RefreshCw,X} from 'lucide-react';
import {birthdayClock,type BirthdayPerson} from '../../lib/birthdayCalendar';
import './birthdays.css';

export type BirthdayLoader=(month:string,signal:AbortSignal)=>Promise<{data:BirthdayPerson[]}>;
type Props={load:BirthdayLoader;onGreet:(person:BirthdayPerson)=>Promise<void>;compact?:boolean;scope:string;selfId?:string};
function monthLabel(month:string){return new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T12:00:00Z'));}
function shiftMonth(month:string,delta:number){const date=new Date(month+'-01T12:00:00Z');date.setUTCMonth(date.getUTCMonth()+delta);return date.toISOString().slice(0,7);}
function Portrait({person,open}:{person:BirthdayPerson;open:()=>void}){
  const [failed,setFailed]=useState(false);useEffect(()=>setFailed(false),[person.photoUrl]);
  return <button type="button" className="bc-portrait" disabled={!person.photoUrl||failed} onClick={open} aria-label={`Ampliar foto de ${person.name}`}>
    {person.photoUrl&&!failed?<img src={person.photoUrl} alt="" loading="lazy" onError={()=>setFailed(true)}/>:<span>{person.name.trim().split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase()}</span>}
  </button>;
}
export default function BirthdayCard({load,onGreet,compact=false,scope,selfId}:Props){
  const [today,setToday]=useState(()=>birthdayClock().day),[selected,setSelected]=useState(()=>birthdayClock().month),[opened,setOpened]=useState(false),[photo,setPhoto]=useState<BirthdayPerson|null>(null);
  const [rows,setRows]=useState<BirthdayPerson[]>([]),[busy,setBusy]=useState(true),[error,setError]=useState(''),[sending,setSending]=useState<string|null>(null),[greetError,setGreetError]=useState('');
  const [revision,setRevision]=useState(0);const latest=useRef(0),greetLock=useRef(false),alive=useRef(true);
  const month=opened?selected:today.slice(0,7);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{setRows([]);setPhoto(null);setOpened(false);setSelected(birthdayClock().month);setGreetError('');},[scope]);
  useEffect(()=>{
    const refresh=()=>{if(document.visibilityState==='hidden'||navigator.onLine===false)return;setToday(birthdayClock().day);setRevision(n=>n+1);};
    const timer=setInterval(refresh,60000);window.addEventListener('focus',refresh);window.addEventListener('online',refresh);window.addEventListener('axecloud:birthdays-updated',refresh);document.addEventListener('visibilitychange',refresh);
    return()=>{clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('online',refresh);window.removeEventListener('axecloud:birthdays-updated',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[]);
  useEffect(()=>{
    const controller=new AbortController(),generation=++latest.current;setBusy(true);setError('');setRows([]);
    load(month,controller.signal).then(result=>{if(!controller.signal.aborted&&generation===latest.current){if(!Array.isArray(result.data))throw Error('Resposta inválida.');setRows(result.data);}}).catch(reason=>{if(!controller.signal.aborted&&generation===latest.current)setError(reason instanceof Error?reason.message:'Não foi possível consultar.');}).finally(()=>{if(!controller.signal.aborted&&generation===latest.current)setBusy(false);});
    return()=>controller.abort();
  },[load,month,scope,revision]);
  const retry=useCallback(()=>setRevision(n=>n+1),[]);
  async function greet(person:BirthdayPerson){if(greetLock.current)return;greetLock.current=true;setSending(person.id);setGreetError('');try{await onGreet(person);if(alive.current)setOpened(false);}catch(reason){if(alive.current)setGreetError(reason instanceof Error?reason.message:'Não foi possível abrir a conversa.');}finally{greetLock.current=false;if(alive.current)setSending(null);}}
  const state=busy?<p className="bc-state" role="status">Consultando aniversariantes…</p>:error?<div className="bc-state" role="alert"><p>{error}</p><button type="button" onClick={retry}><RefreshCw size={14}/>Tentar novamente</button></div>:!rows.length?<p className="bc-state">Nenhum aniversariante neste mês.</p>:null;
  const list=(people:BirthdayPerson[],actions:boolean)=><ul className="bc-list">{people.map(person=><li key={person.id}><Portrait person={person} open={()=>setPhoto(person)}/><span className="bc-person"><strong>{person.name}</strong><small>{person.isToday?<b>É hoje! 🎉</b>:`${String(person.birthDay).padStart(2,'0')}/${String(person.birthMonth).padStart(2,'0')}`}</small></span>{actions&&(person.canGreet?<button className="bc-greet" type="button" disabled={sending!==null} onClick={()=>void greet(person)} aria-label={`Dar parabéns a ${person.name}`}><MessageCircle size={16}/><span>{sending===person.id?'Abrindo…':'Dar parabéns'}</span></button>:<small className="bc-unavailable">{person.id===selfId?'Seu aniversário':'Sem acesso ao chat'}</small>)}</li>)}</ul>;
  return <>
    <section className={`bc-card ${compact?'bc-compact':''}`} aria-label="Aniversariantes do mês" aria-busy={busy}>
      <header><span className="bc-icon"><Cake size={21}/></span><span className="bc-count">{busy?'Consultando':error?'Indisponível':`${rows.length} no mês`}</span></header>
      <h2>Aniversariantes do mês</h2>
      {state||list(rows.slice(0,compact?3:5),!compact)}
      {greetError&&!opened&&<p role="alert" className="bc-error">{greetError}</p>}
      <button type="button" className="bc-all" onClick={()=>{setSelected(today.slice(0,7));setOpened(true);}}><span>Ver todos os aniversariantes</span><ArrowUpRight size={16}/></button>
    </section>
    <Dialog.Root open={opened} onOpenChange={setOpened}><Dialog.Portal><Dialog.Overlay className="bc-overlay"/><Dialog.Content className="bc-dialog" aria-describedby="bc-description"><div className="bc-dialog-heading"><div><Dialog.Title>Aniversariantes da casa</Dialog.Title><Dialog.Description id="bc-description">Um novo ciclo para celebrar com a corrente.</Dialog.Description></div><Dialog.Close className="bc-close" aria-label="Fechar aniversariantes"><X size={20}/></Dialog.Close></div>
      <nav className="bc-month" aria-label="Escolher mês"><button type="button" aria-label="Mês anterior" onClick={()=>setSelected(shiftMonth(selected,-1))}><ChevronLeft size={20}/></button><strong aria-live="polite">{monthLabel(selected)}</strong><button type="button" aria-label="Próximo mês" onClick={()=>setSelected(shiftMonth(selected,1))}><ChevronRight size={20}/></button></nav>
      <div className="bc-dialog-list">{state||list(rows,true)}</div>{greetError&&<p role="alert" className="bc-error">{greetError}</p>}
    </Dialog.Content></Dialog.Portal></Dialog.Root>
    <Dialog.Root open={Boolean(photo)} onOpenChange={open=>{if(!open)setPhoto(null);}}><Dialog.Portal><Dialog.Overlay className="bc-overlay bc-photo-overlay"/><Dialog.Content className="bc-dialog bc-photo-dialog" aria-describedby={undefined}><Dialog.Title>{photo?.name}</Dialog.Title><Dialog.Close className="bc-close" aria-label="Fechar foto"><X size={20}/></Dialog.Close>{photo?.photoUrl&&<img src={photo.photoUrl} alt={`Foto de ${photo.name}`}/>}</Dialog.Content></Dialog.Portal></Dialog.Root>
  </>;
}
