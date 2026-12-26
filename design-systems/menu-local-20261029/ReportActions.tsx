import{lazy,Suspense,useEffect,useRef,useState}from'react';
import{Download,ExternalLink,FileText,LoaderCircle,Printer}from'lucide-react';
import{authFetch}from'../../src/lib/authenticatedFetch';
import{withCompatibleAbortTimeout}from'../../src/lib/browserCapabilities';
import{brazilFinancialMonth}from'../../src/lib/financialOverview';
import{REPORT_TITLES,type ReportCapabilities,type ReportKind,type ReportRequest}from'../../lib/reports';
import{previewSession}from'./remote/session';
import{WorkflowDialog}from'./WorkflowUI';
import'./reports.css';
const PdfReader=lazy(()=>import('../../src/components/library/PdfReader'));
type Props={kind:ReportKind;id?:string;filters?:ReportRequest['filters'];label?:string};
const capCache=new Map<string,{until:number;promise:Promise<ReportCapabilities>}>();
function readCapabilities(tenant:string,key:string){const old=capCache.get(key);if(old&&old.until>Date.now())return old.promise;const promise=authFetch('/api/v1/relatorios/capabilities?tenantId='+encodeURIComponent(tenant),{cache:'no-store'}).then(async r=>{if(!r.ok)throw Error('Relatórios indisponíveis.');return r.json() as Promise<ReportCapabilities>;}).catch(e=>{capCache.delete(key);throw e;});capCache.set(key,{until:Date.now()+15000,promise});return promise;}
export function ReportActions({kind,id,filters,label='Imprimir / gerar PDF'}:Props){
 const session=(()=>{try{return previewSession();}catch{return null;}})(),tenant=session?.tenantId||'';
 const [caps,setCaps]=useState<ReportCapabilities|null>(null),[open,setOpen]=useState(false);
 const key=JSON.stringify([session?.userId,tenant,session?.profile?.permissoes]);
 useEffect(()=>{let live=true;setCaps(null);if(tenant)void readCapabilities(tenant,key).then(c=>{if(live)setCaps(c);}).catch(()=>{});return()=>{live=false;};},[tenant,key]);
 const allowed=caps?.enabled&&(kind==='financeiro'?caps.finance:kind==='ficha-obrigacao'?caps.giras:caps.members);
 if(!allowed)return null;
 return <><button type="button" className="report-trigger" onClick={()=>setOpen(true)}><Printer size={16}/><span>{label}</span></button>{open&&<ReportDialog kind={kind} id={id} filters={filters} caps={caps!} tenant={tenant} onClose={()=>setOpen(false)}/>}</>;
}
function ReportDialog({kind,id,filters,caps,tenant,onClose}:Props&{caps:ReportCapabilities;tenant:string;onClose:()=>void}){
 const month=(filters?.start||brazilFinancialMonth()).slice(0,7),[year,mon]=month.split('-').map(Number);
 const [start,setStart]=useState(filters?.start||month+'-01'),[end,setEnd]=useState(filters?.end||new Date(Date.UTC(year,mon,0)).toISOString().slice(0,10));
 const [options,setOptions]=useState({includePhone:false,includeEmail:false,includeEvolution:kind==='ficha-filho'&&caps.giras,includeObligations:kind==='ficha-filho'&&caps.giras,includeNotes:false});
 const [file,setFile]=useState<File|null>(null),[url,setUrl]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[printNotice,setPrintNotice]=useState('');
 const controller=useRef<AbortController|null>(null),lock=useRef(false),live=useRef(true),generateButton=useRef<HTMLButtonElement>(null),previewActions=useRef<HTMLDivElement>(null);
 useEffect(()=>{live.current=true;return()=>{live.current=false;controller.current?.abort();};},[]);
 useEffect(()=>{if(!file){setUrl('');return;}const next=URL.createObjectURL(file);setUrl(next);return()=>URL.revokeObjectURL(next);},[file]);
 useEffect(()=>{if(file)previewActions.current?.querySelector<HTMLAnchorElement>('a')?.focus({preventScroll:true});else generateButton.current?.focus({preventScroll:true});},[file]);
 function reset(){setFile(null);setError('');setPrintNotice('');}
 function toggle(key:keyof typeof options,value:boolean){reset();setOptions(old=>({...old,...(key!=='includeNotes'?{includeNotes:false}:{}),[key]:value}));}
 async function generate(){if(lock.current)return;lock.current=true;setBusy(true);reset();controller.current=new AbortController();
  try{const request:ReportRequest={tenantId:tenant,...(id?{id}:{}),filters:kind==='financeiro'?{start,end}:filters||{},options:kind==='filhos'?{includePhone:options.includePhone,includeEmail:options.includeEmail}:kind==='ficha-filho'?{includeEvolution:options.includeEvolution,includeObligations:options.includeObligations,includeNotes:options.includeNotes}:{}};
   const response=await withCompatibleAbortTimeout(controller.current.signal,60000,signal=>authFetch('/api/v1/relatorios/'+kind,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request),signal}));
   if(!response.ok){const body=await response.json().catch(()=>({}));throw Error(body.error||'Não foi possível gerar o documento. Tente novamente.');}
   if(!response.headers.get('content-type')?.includes('application/pdf'))throw Error('O serviço não retornou um PDF válido.');
   const blob=await response.blob();if(await blob.slice(0,5).text()!=='%PDF-')throw Error('O arquivo recebido não é um PDF válido.');
   if(live.current)setFile(new File([blob],`axecloud-${kind}.pdf`,{type:'application/pdf'}));
  }catch(reason){if(live.current&&!controller.current?.signal.aborted)setError(reason instanceof DOMException&&reason.name==='AbortError'?'A geração demorou mais que o esperado. Tente novamente.':reason instanceof Error?reason.message:'Não foi possível gerar o documento.');}
  finally{lock.current=false;if(live.current)setBusy(false);}
 }
 const check=(key:keyof typeof options,text:string,disabled=false)=><label className="report-check"><input type="checkbox" checked={options[key]} disabled={disabled||busy} onChange={e=>toggle(key,e.target.checked)}/><span>{text}</span></label>;
 return <WorkflowDialog open focusFirst contentClassName={`report-dialog${file?' has-preview':''}`} title={REPORT_TITLES[kind]} description="Escolha o conteúdo e confira o PDF antes de imprimir ou baixar." onOpenChange={open=>{if(!open)onClose();}}>
  {!file&&<div className="report-options">
   {kind==='filhos'&&<><p>O documento usa a busca, a ordenação e o filtro da lista de filhos.</p>{(filters?.memberFilter==='debt'||filters?.sort==='attention')&&!caps.finance&&<p role="alert" className="wf-error">O filtro de mensalidades exige autorização financeira.</p>}{check('includePhone','Incluir telefone')}{check('includeEmail','Incluir e-mail')}</>}
   {kind==='ficha-filho'&&<><p>Dados cadastrais sempre incluídos.</p>{check('includeEvolution','Evolução espiritual registrada',!caps.giras)}{check('includeObligations','Obrigações e orientações',!caps.giras)}{!caps.giras&&<p>As seções de evolução e obrigações exigem acesso à agenda.</p>}{caps.notes?check('includeNotes','Incluir anotações sigilosas — uso reservado ao titular'):<p>Anotações sigilosas não estão disponíveis neste acesso.</p>}</>}
   {kind==='financeiro'&&<><div className="wf-pair"><label className="wf-field">Início<input type="date" required value={start} disabled={busy} onChange={e=>{reset();setStart(e.target.value);}}/></label><label className="wf-field">Fim<input type="date" required value={end} disabled={busy} onChange={e=>{reset();setEnd(e.target.value);}}/></label></div><p>Todos os movimentos do período, com saldo inicial e final. Pendências aparecem separadas e não entram no caixa.</p></>}
   {kind==='ficha-obrigacao'&&<p>A ficha reproduz os registros da obrigação e inclui espaço para conferência no papel. Imprimir não altera sua situação no sistema.</p>}
   {error&&<p className="wf-error" role="alert">{error}</p>}
   <button ref={generateButton} className="wf-button" type="button" disabled={busy||(kind==='filhos'&&(filters?.memberFilter==='debt'||filters?.sort==='attention')&&!caps.finance)} onClick={()=>void generate()}>{busy?<LoaderCircle className="report-spin" size={17}/>:<FileText size={17}/>} {busy?'Gerando documento…':'Gerar PDF'}</button>
  </div>}
  {file&&<section className="report-preview" aria-label="Prévia do documento"><div ref={previewActions} className="report-document-actions"><a className="wf-button secondary" href={url} download={file.name}><Download size={16}/>Baixar PDF</a><button className="wf-button secondary" type="button" onClick={()=>{const opened=window.open(url,'_blank');if(opened){opened.opener=null;setPrintNotice('Use a opção de impressão do visualizador do navegador. No celular, você também pode compartilhar ou baixar o PDF.');}else setPrintNotice('O navegador bloqueou a abertura. Use Baixar PDF e abra o arquivo para imprimir.');}}><Printer size={16}/>Abrir para imprimir<ExternalLink size={13}/></button><button className="wf-button secondary report-edit-options" type="button" onClick={()=>{reset();setOptions(old=>({...old,includeNotes:false}));}}><FileText size={16}/>Preparar outro PDF</button></div>{printNotice&&<p role="status">{printNotice}</p>}<Suspense fallback={<p>Carregando prévia…</p>}><PdfReader source={file} initialScale="page-fit" title={REPORT_TITLES[kind]}/></Suspense></section>}
 </WorkflowDialog>;
}
