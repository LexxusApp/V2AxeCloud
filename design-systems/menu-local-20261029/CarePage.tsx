import {useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode} from 'react';
import {ArrowLeft, BookOpen, CalendarDays, ChevronRight, Clock3, LoaderCircle, Package, Pencil, Plus, RefreshCw, Search, Settings2, UsersRound, Wallet} from 'lucide-react';
import {authFetch} from '../../src/lib/authenticatedFetch';
import {careBookingIssue, parseCareMoney} from '../../lib/care';
import {WorkflowDialog, WorkflowEmpty} from './WorkflowUI';
import {CareOperationDialog, type CareOperation} from './CareOperationDialog';
import {CareEncounterForm, newEncounterDraft} from './CareEncounterForm';
import {CarePayments, CarePersonRecord} from './CarePersonRecord';
import {CareWorkForm} from './CareWorkForm';
import './care.css';

type Row = Record<string, any>;
type Bootstrap = {settings: Row; people: Row[]; services: Row[]; appointments: Row[]; quotes: Row[]; charges: Row[]; stock: Row[]; legacy: Row[]; capabilities: Row};
const PILOT_TENANT = 'fad75b91-d2eb-4805-b5a3-c19e8a073bed';
const EMPTY: Bootstrap = {settings: {weekly_hours: [], blocks: []}, people: [], services: [], appointments: [], quotes: [], charges: [], stock: [], legacy: [], capabilities: {}};
const money = (value: unknown) => (Number(value || 0) / 100).toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
const date = (value?: string, withTime = false) => value ? new Intl.DateTimeFormat('pt-BR', {dateStyle: 'short', ...(withTime ? {timeStyle: 'short'} : {}), timeZone: 'America/Sao_Paulo'}).format(new Date(value.length === 10 ? value + 'T12:00:00-03:00' : value)) : 'Não informado';
const statuses: Record<string, string> = {confirmed: 'Confirmado', in_progress: 'Em atendimento', completed: 'Realizado', no_show: 'Não compareceu', cancelled: 'Cancelado'};

export default function CarePage({tenantId, houseName = 'Terreiro Teste', initialTab = 'people', embedded = false}: {tenantId?: string | null; houseName?: string; initialTab?: string; embedded?: boolean}) {
  const tenant = String(tenantId || '');
  const [data, setData] = useState<Bootstrap>(EMPTY);
  const [tab, setTab] = useState(initialTab === 'atendimento-agenda' ? 'agenda' : 'people');
  const [showTools, setShowTools] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [createPanel, setCreatePanel] = useState<string | null>(null);
  const [operation, setOperationState] = useState<CareOperation | null>(null);
  const [catalogArchived, setCatalogArchived] = useState(false);
  const [personFilter,setPersonFilter]=useState('active');
  const [query, setQuery] = useState('');
  const [selectedPerson, setSelectedPerson] = useState<string | null>(null);
  const [notes, setNotes] = useState<Row[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [notesError, setNotesError] = useState('');
  const recordRequest = useRef(0);
  const capabilities = useRef<Row>({});
  const [noteForm, setNoteForm] = useState(newEncounterDraft);
  const [workSuggestion, setWorkSuggestion] = useState<Row>({});
  const [booking, setBooking] = useState({person_id: '', service_id: '', starts_at: '', return_of: ''});
  const commands = useRef(new Map<string, string>());
  const reload = useCallback(async () => {
    if (tenant !== PILOT_TENANT) {setLoading(false); return;}
    setRefreshing(true);
    try {
      const response = await authFetch(`/api/v1/consultas/bootstrap?tenantId=${encodeURIComponent(tenant)}`, {cache: 'no-store'});
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Não foi possível carregar os consulentes.');
      capabilities.current = {...EMPTY.capabilities, ...payload.capabilities};
      setData({...EMPTY, ...payload, settings: payload.settings || EMPTY.settings, capabilities: capabilities.current});
      if (!capabilities.current.view && !capabilities.current.manage && !capabilities.current.records && capabilities.current.finance) setTab('payments');
      return true;
    } catch (e) {setError(e instanceof Error ? e.message : 'Falha ao carregar os dados.'); return false;}
    finally {setLoading(false); setRefreshing(false);}
  }, [tenant]);
  useEffect(() => {setSelectedPerson(null); setNotes([]); recordRequest.current++; void reload();}, [reload]);
  const people = useMemo(() => {
    const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return data.people.filter(p => (personFilter==='archived'?p.active===false:p.active!==false)).filter(p => normalize(`${p.name} ${p.phone || ''} ${p.city || ''}`).includes(normalize(query))).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [data.people, query,personFilter]);
  const person = data.people.find(p => p.id === selectedPerson);
  const caps = data.capabilities;
  const catalog = data.services.filter(service => catalogArchived === (service.active === false));
  const bookingService = data.services.find(s => s.id === booking.service_id);
  const bookingIssue = careBookingIssue(data.settings as any, booking.starts_at ? booking.starts_at + ':00-03:00' : '', Number(bookingService?.duration_minutes || 0), data.appointments as any[], data.settings.blocks || []);
  const bookingHours = (data.settings.weekly_hours || []).map((h: Row) => `${['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'][h.weekday]} ${h.start?.slice(0, 5)}–${h.end?.slice(0, 5)}`).join(' · ');
  const setOperation = (value: CareOperation | null) => {setError(''); setOperationState(value);};
  async function perform(action: string, input: Row, message: string): Promise<{ok: boolean; result?: Row}> {
    if (busyRef.current) return {ok: false};
    busyRef.current = true; setBusy(true); setError(''); setFeedback('');
    const signature = `${action}:${JSON.stringify(input)}`;
    const requestId = commands.current.get(signature) || crypto.randomUUID();
    commands.current.set(signature, requestId);
    try {
      const response = await authFetch('/api/v1/consultas/actions', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({tenantId: tenant, requestId, action, input})});
      const payload = await response.json();
      if (!response.ok) {if (response.status === 409) await reload(); throw new Error(payload.error || 'Não foi possível salvar. Tente novamente.');}
      // A successful mutation remains successful even when the subsequent refresh fails.
      await reload(); commands.current.delete(signature); setFeedback(message);
      window.dispatchEvent(new CustomEvent('axecloud:care-updated'));
      return {ok: true, result: payload.data};
    } catch (e) {setError(e instanceof Error ? e.message : 'Não foi possível salvar. Tente novamente.'); return {ok: false};}
    finally {busyRef.current = false; setBusy(false);}
  }
  async function run(action: string, input: Row, message: string) {return (await perform(action, input, message)).ok;}
  async function choosePerson(value: string) {
    const request = ++recordRequest.current;
    setSelectedPerson(value || null); setNotes([]); setNotesError(''); setNotesLoading(false);
    if (!value || !capabilities.current.records) return;
    setNotesLoading(true);
    try {
      const response = await authFetch(`/api/v1/consulentes/${encodeURIComponent(value)}/prontuario?tenantId=${encodeURIComponent(tenant)}`, {cache: 'no-store'});
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Não foi possível carregar o histórico.');
      if (request === recordRequest.current) setNotes(Array.isArray(payload.data) ? payload.data : []);
    } catch (e) {if (request === recordRequest.current) setNotesError(e instanceof Error ? e.message : 'Falha ao abrir o histórico.');}
    finally {if (request === recordRequest.current) setNotesLoading(false);}
  }
  function startCreate(panel: string) {setError(''); setFeedback(''); setCreatePanel(panel);}
  function registerEncounter(appointmentId = '') {setNoteForm({...newEncounterDraft(), appointment_id: appointmentId}); startCreate('note');}
  function prepareQuote(note?: Row) {setWorkSuggestion(note || {}); startCreate('work');}
  async function submitNote(event: FormEvent) {
    event.preventDefault();
    if (!person || !caps.records_manage) return;
    const amount = noteForm.amount.trim() ? parseCareMoney(noteForm.amount) : 0;
    if (!Number.isSafeInteger(amount) || amount < 0) return setError('Confira o valor da consulta.');
    const occurred = new Date(noteForm.occurred_at + ':00-03:00');
    if (!Number.isFinite(occurred.getTime())) return setError('Informe a data do atendimento.');
    const ok = await run('encounter.register', {person_id: person.id, appointment_id: noteForm.appointment_id || null, occurred_at: occurred.toISOString(), encounter_type: noteForm.encounter_type, entity: noteForm.encounter_type === 'Atendimento com entidade' ? noteForm.entity : '', private_notes: noteForm.private_notes, guidance: noteForm.guidance, suggested_work: noteForm.suggested_work, shared: noteForm.shared, amount_cents: amount}, amount ? 'Atendimento salvo. Registre o pagamento na ficha quando receber.' : 'Atendimento salvo no histórico.');
    if (ok) {setCreatePanel(null); setNoteForm(newEncounterDraft()); await choosePerson(person.id);}
  }
  async function submitBooking(event: FormEvent) {
    event.preventDefault();
    if (bookingIssue) return setError(bookingIssue);
    if (!booking.person_id || !bookingService || !booking.starts_at) return setError('Escolha a pessoa, o serviço e o horário.');
    const ok = await run('appointment.book', {person_id: booking.person_id, service_id: booking.service_id, starts_at: new Date(booking.starts_at + ':00-03:00').toISOString(), ...(booking.return_of ? {return_of: booking.return_of} : {})}, 'Horário reservado.');
    if (ok) {setCreatePanel(null); setBooking({person_id: '', service_id: '', starts_at: '', return_of: ''});}
  }
  function createDialog(panel: string, title: string, description: string, children: ReactNode) {
    return <WorkflowDialog open={createPanel === panel} focusFirst contentClassName={panel==='note'||panel==='work' ? 'care-dialog care-dialog-wide' : 'care-dialog'} onOpenChange={open => {if (!open && !busy) setCreatePanel(null);}} title={title} description={description}>{error && <p className="care-alert" role="alert">{error}</p>}<fieldset className="care-busy-fieldset" disabled={busy}>{children}</fieldset></WorkflowDialog>;
  }
  async function saveOperation(action: string, input: Row) {
    const messages: Record<string, string> = {'person.save': 'Cadastro salvo.', 'service.save': 'Trabalho cadastrado.', 'note.save': 'Atendimento atualizado.', 'quote.accept_in_person': 'Trabalho autorizado. Materiais reservados e valor a receber registrado.', 'quote.complete': 'Trabalho concluído. Materiais conferidos e estoque atualizado.', 'charge.receive': 'Pagamento registrado no financeiro.', 'quote.save': 'Trabalho atualizado. A nova versão precisa de autorização.'};
    const outcome = await perform(action, input, messages[action] || 'Alteração salva.');
    if (outcome.ok && action === 'person.save' && input.status_change) {
      const restore = input.status_change === 'restore';
      setFeedback(restore ? 'Consulente restaurado.' : input.status_change === 'delete' ? 'Cadastro excluído.' : 'Consulente removido da lista de ativos. O histórico foi preservado.');
      setPersonFilter(input.status_change === 'delete' ? 'archived' : 'active');
      setTab('people');
      await choosePerson(restore ? input.id : '');
    }
    if (outcome.ok && action === 'service.save' && input.status_change) {
      setFeedback(input.status_change === 'archive' ? 'Trabalho removido do catálogo ativo.' : 'Trabalho restaurado.');
    }
    if (outcome.ok && action === 'person.save' && !input.id && outcome.result?.id) {setTab('people'); await choosePerson(outcome.result.id);}
    if (outcome.ok && action === 'note.save' && selectedPerson) await choosePerson(selectedPerson);
    return outcome.ok;
  }
  if (tenant !== PILOT_TENANT) return <div className="care-page"><WorkflowEmpty title="Piloto restrito" text="A área de consulentes está disponível apenas para o terreiro Teste."/></div>;
  if (loading) return <div className="care-page care-loading" role="status"><LoaderCircle className="care-spin"/>Carregando consulentes…</div>;
  if (!caps.view && !caps.manage && !caps.records && !caps.finance && !error) return <div className="care-page"><WorkflowEmpty title="Acesso não liberado" text="Peça ao titular autorização para acessar esta área."/></div>;
  return <div className="care-page"><div className="care-shell">
    {!embedded && <header className="care-header"><h1>Consulentes e atendimentos</h1><p>O cadastro, as consultas e os trabalhos de cada pessoa, em uma só ficha.</p></header>}
    <div className="care-navigation"><nav aria-label="Áreas de atendimento">
      {caps.finance && !caps.view && !caps.manage && !caps.records && <button type="button" aria-current="page" onClick={() => setTab('payments')}><Wallet size={18}/>Recebimentos</button>}
      {(caps.view || caps.manage || caps.records) && <button type="button" aria-current={tab === 'people' ? 'page' : undefined} onClick={() => {setTab('people');setFeedback('');setError('');void choosePerson('');}}><UsersRound size={18}/>Consulentes</button>}
      {(caps.view || caps.manage) && <button type="button" aria-current={tab === 'services' ? 'page' : undefined} onClick={() => {setTab('services');setFeedback('');setError('');void choosePerson('');}}><BookOpen size={18}/>Trabalhos</button>}
    </nav><button type="button" className="care-icon-button" aria-label="Atualizar dados" disabled={busy || refreshing} onClick={async () => {setError(''); await reload(); if (selectedPerson) await choosePerson(selectedPerson);}}><RefreshCw size={17} className={refreshing ? 'care-spin' : ''}/></button></div>
    {error && !createPanel && !operation && <div className="care-alert" role="alert"><p>{error}</p><button type="button" disabled={refreshing} onClick={() => {setError(''); void reload();}}>Tentar novamente</button></div>}
    {feedback && <p className="care-success" role="status">{feedback}</p>}
    {tab === 'people' && (person ? <CarePersonRecord key={person.id} person={person} notes={notes} quotes={data.quotes.filter(q => q.person_id === person.id)} charges={data.charges.filter(c => c.person_id === person.id)} stock={data.stock} caps={caps} busy={busy} loadingNotes={notesLoading} notesError={notesError} onRetry={() => void choosePerson(person.id)} onBack={() => void choosePerson('')} onRegister={() => registerEncounter()} onEdit={() => setOperation({action: 'person.save', title: 'Editar cadastro', input: person})} onLink={() => setOperation({action: 'identity.link', title: 'Conferir vínculo do WhatsApp', input: {person_id: person.id, phone: person.phone}})} onQuote={prepareQuote} onOperation={setOperation} onRun={run}/> : <>
      <section className="care-card care-directory">
        <header className="care-register-heading">
          <div><h2>Consulentes da casa</h2><p>Abra uma ficha para registrar atendimentos e acompanhar trabalhos.</p></div>
          {caps.manage && <button type="button" className="wf-button" onClick={() => setOperation({action: 'person.save', title: 'Cadastrar consulente', input: {name: '', birth_date: '', city: '', phone: '', email: '', source: ''}})}><Plus size={17}/>Cadastrar consulente</button>}
        </header>
        <div className="care-directory-toolbar">
          <label className="wf-search"><Search size={17}/><input aria-label="Buscar consulente" placeholder="Buscar nome, telefone ou cidade" value={query} onChange={event => setQuery(event.target.value)}/></label>
          <div className="care-directory-filters" role="group" aria-label="Situação dos consulentes">
            {([['active','Ativos'],['archived','Arquivados']] as const).map(([value,label]) => <button key={value} type="button" aria-pressed={personFilter===value} onClick={() => {setPersonFilter(value);setFeedback('');}}>{label}<span>{data.people.filter(p => value==='archived' ? p.active===false : p.active!==false).length}</span></button>)}
          </div>
        </div>
        {!people.length ? <WorkflowEmpty
          title={query ? 'Nenhum consulente encontrado' : personFilter==='archived' ? 'Nenhum consulente arquivado' : 'Nenhum consulente ativo'}
          text={query ? 'Tente outro nome, telefone ou cidade.' : personFilter==='archived' ? 'Os cadastros arquivados ficam aqui.' : caps.manage ? 'Cadastre uma pessoa para abrir a ficha e registrar o primeiro atendimento.' : 'Os cadastros ativos da casa aparecem aqui.'}
        /> : <div className="care-directory-list">
          <div className="care-directory-labels" aria-hidden="true"><span>Consulente</span><span>Nascimento</span><span>Cidade</span><span/></div>
          {people.map(p => <button type="button" className="care-directory-row" key={p.id} onClick={() => {setFeedback('');void choosePerson(p.id);}}>
            <span className="care-directory-person"><span className="care-avatar" aria-hidden="true">{String(p.name).trim().slice(0,1).toUpperCase()}</span><span><strong>{p.name}</strong>{p.phone && <small>{p.phone}</small>}</span></span>
            <span className="care-directory-birth">{date(p.birth_date)}</span><span className="care-directory-city">{p.city || 'Não informada'}</span>
            <span className="care-open-record">Abrir ficha<ChevronRight size={16}/></span>
          </button>)}
        </div>}
      </section>
    </>)}
    {tab === 'services' && <section className="care-card care-catalog-card">
      <header className="care-register-heading">
        <div><h2>Catálogo de trabalhos</h2><p>Cadastre o valor e os materiais para reutilizar na ficha do consulente.</p></div>
        {caps.manage && <button type="button" className="wf-button" onClick={() => setOperation({action: 'service.save', title: 'Cadastrar trabalho', input: {name: '', description: '', duration_minutes: 30, price_cents: null, public_booking: false, materials: [], active: true}})}><Plus size={17}/>Cadastrar trabalho</button>}
      </header>
      <div className="care-directory-filters care-catalog-filters" role="group" aria-label="Situação dos trabalhos">
        <button type="button" aria-pressed={!catalogArchived} onClick={() => setCatalogArchived(false)}>Ativos</button>
        <button type="button" aria-pressed={catalogArchived} onClick={() => setCatalogArchived(true)}>Arquivados</button>
      </div>
      {!catalog.length ? <WorkflowEmpty title={catalogArchived ? 'Nenhum trabalho arquivado' : 'Nenhum trabalho ativo'} text={catalogArchived ? 'Os trabalhos removidos do catálogo ativo ficam aqui.' : 'Cadastre os trabalhos que a casa realiza.'}/> : <ul className="care-catalog">
        {catalog.map(service => <li className="care-catalog-row" key={service.id}>
          <div className="care-catalog-name"><span className="care-avatar"><Package size={19}/></span><div><h3>{service.name}</h3>{service.description && <p className="care-preserve">{service.description}</p>}</div></div>
          <div className="care-catalog-price"><strong>{service.price_cents == null ? 'Valor a combinar' : money(service.price_cents)}</strong>{!service.active && <span className="care-badge">Inativo</span>}</div>
          <div className="care-catalog-stock">
            {service.materials?.length ? <details><summary>{service.materials.length} {service.materials.length===1 ? 'material previsto' : 'materiais previstos'}</summary>
              <ul className="care-catalog-materials">{service.materials.map((m: Row, index: number) => {
                const stock = data.stock.find(item => item.id === m.item_id);
                return <li key={index}>{m.name || stock?.name || 'Material'}<span>{(m.quantity_milli / 1000).toLocaleString('pt-BR')} {stock?.unit}</span></li>;
              })}</ul>
            </details> : <span>Sem materiais previstos</span>}
          </div>
          {caps.manage && <div className="care-catalog-actions"><button type="button" className="wf-button secondary" aria-label={`Editar trabalho: ${service.name}`} onClick={() => setOperation({action: 'service.save', title: 'Editar trabalho', input: service})}><Pencil size={15}/>Editar</button>
            <button type="button" className={catalogArchived ? 'wf-button secondary' : 'wf-button secondary care-danger-button'} onClick={() => setOperation({action: 'service.save', title: catalogArchived ? 'Restaurar trabalho' : 'Remover trabalho', input: {...service, active: catalogArchived, status_change: catalogArchived ? 'restore' : 'archive'}})}>{catalogArchived ? 'Restaurar trabalho' : 'Remover trabalho'}</button>
          </div>}
        </li>)}
      </ul>}
    </section>}
    {person && createDialog('note', 'Registrar atendimento', person.name, <CareEncounterForm draft={noteForm} onChange={setNoteForm} onSubmit={submitNote} busy={busy} canCharge={!!caps.finance_manage} services={data.services}/>)}
    {person && createDialog('work', 'Adicionar trabalho ao consulente', 'Escolha um trabalho cadastrado ou preencha os dados desta indicação.', <CareWorkForm key={createPanel === 'work' ? 'open' : 'closed'} person={person} suggestion={workSuggestion.suggested_work} appointmentId={workSuggestion.appointment_id} services={data.services} stock={data.stock} busy={busy} onSave={async input => {const ok = await run('quote.save', input, 'Trabalho salvo na ficha. Confirme a autorização do consulente para reservar os materiais.'); if (ok) setCreatePanel(null); return ok;}}/>)}
    {tab === 'agenda' && <div className="care-view-actions"><div><h2>Agenda (opcional)</h2><p>Use apenas para consultas com horário marcado. Para atender na hora, registre direto na ficha.</p></div>{caps.manage && <button className="care-button" type="button" onClick={() => startCreate('agenda')}><Plus size={16}/>Reservar horário</button>}</div>}
    {tab === 'agenda' && <section className="care-grid"><div className="care-card"><div className="care-section-head"><div><h2>Agenda da casa</h2><p>Horários confirmados e retornos.</p></div></div>{!data.appointments.filter(a=>!a.walk_in).length ? <WorkflowEmpty title="A agenda está livre" text="Um horário confirmado aparece aqui."/> : <div className="care-record-list">{data.appointments.filter(a=>!a.walk_in).map(item => <article key={item.id} className="care-record"><header><strong>{date(item.starts_at, true)}</strong><span className={`care-badge status-${item.status}`}>{statuses[item.status] || item.status}</span></header><p>{data.people.find(p => p.id === item.person_id)?.name || 'Consulente'} · {data.services.find(s => s.id === item.service_id)?.name || 'Atendimento'}</p>{data.capabilities.manage && ['confirmed','in_progress'].includes(item.status) && <div className="care-actions">{data.capabilities.records_manage&&<button type="button" onClick={async()=>{await choosePerson(item.person_id);setTab('people');registerEncounter(item.id);}}>Registrar atendimento</button>}{item.status==='confirmed'&&<><button type="button" onClick={()=>setOperation({action:'appointment.reschedule',title:'Remarcar atendimento',input:item})}>Remarcar</button><button type="button" onClick={()=>setOperation({action:'appointment.cancel',title:'Cancelar atendimento',input:item})}>Cancelar</button></>}{item.status === 'confirmed' && <button type="button" onClick={() => void run('appointment.status', { id: item.id, version: item.version, status: 'in_progress' }, 'Atendimento iniciado.')} disabled={busy}>Iniciar atendimento</button>}<button type="button" onClick={() => {if(item.quote_id){void choosePerson(item.person_id);setTab('people');setFeedback('Confira os materiais e conclua o trabalho na ficha do consulente.');}else setOperation({action:'appointment.status',title:'Concluir atendimento',input:{id:item.id,version:item.version,status:'completed',consumption:item.materials||[]}});}} disabled={busy}>Concluir</button><button type="button" onClick={() => void run('appointment.status', { id: item.id, version: item.version, status: 'no_show' }, 'Ausência registrada.')} disabled={busy}>Não compareceu</button></div>}</article>)}</div>}</div>{createDialog('agenda','Reservar horário','Escolha a pessoa, o serviço e o horário da casa.',<><div className="care-inline-note"><Clock3 size={16}/><span>{bookingHours?`Horários da casa (Brasília): ${bookingHours}`:'Nenhum período de atendimento configurado.'}</span></div><form className="care-form" onSubmit={submitBooking}><label className="care-field">Pessoa<select required value={booking.person_id} onChange={e => setBooking(v => ({ ...v, person_id: e.target.value }))}><option value="">Selecione</option>{data.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label className="care-field">Serviço<select required value={booking.service_id} onChange={e => setBooking(v => ({ ...v, service_id: e.target.value }))}><option value="">Selecione</option>{data.services.filter(s => s.active).map(s => <option key={s.id} value={s.id}>{s.name} · {Number(s.duration_minutes)} min</option>)}</select></label><label className="care-field">Início<input type="datetime-local" required value={booking.starts_at} onChange={e => setBooking(v => ({ ...v, starts_at: e.target.value }))}/></label><label className="care-field">Retorno de<select value={booking.return_of} onChange={e=>setBooking(v=>({...v,return_of:e.target.value}))}><option value="">Primeiro atendimento</option>{data.appointments.filter(a=>a.person_id===booking.person_id).map(a=><option key={a.id} value={a.id}>{date(a.starts_at,true)} · {a.service_name||'Atendimento'}</option>)}</select></label>{bookingIssue&&<p className="care-alert" role="status">{bookingIssue}</p>}{data.capabilities.owner&&<button className="care-quiet-button" type="button" onClick={()=>{setCreatePanel(null);setOperation({action:'settings.save',title:'Horários de atendimento e portal',input:data.settings});}}>Configurar dias e horários</button>}<footer className="care-dialog-actions"><button className="care-button" type="submit" disabled={busy||!data.capabilities.manage||!!bookingIssue}><CalendarDays size={16}/>Confirmar horário</button></footer></form><div className="care-inline-note"><Clock3 size={16}/> Um horário por vez na agenda da casa.</div></>)}</section>}

    {tab==='agenda'&&data.capabilities.manage&&<section className="care-card"><h2>Bloqueios da agenda</h2><button type="button" onClick={()=>setOperation({action:'block.save',title:'Bloquear período',input:{}})}>Adicionar bloqueio</button>{(data.settings?.blocks||[]).map((b:Row)=><p key={b.id}>{date(b.starts_at,true)} — {date(b.ends_at,true)} · {b.reason}<button type="button" disabled={busy} onClick={()=>void run('block.remove',{id:b.id},'Bloqueio removido.')}>Liberar período</button></p>)}</section>}

    {tab === 'payments' && caps.finance && <><h2>Recebimentos dos consulentes</h2>{data.people.map(p => {const charges = data.charges.filter(c => c.person_id === p.id); return charges.length > 0 && <section key={p.id} className="care-payment-group"><h3>{p.name}</h3><CarePayments charges={charges} caps={caps} busy={busy} onOperation={setOperation}/></section>;})}{!data.charges.length && <p className="care-hint">Nenhum valor a receber. As cobranças aparecem ao registrar consultas com valor ou autorizar trabalhos.</p>}</>}
    <section className="care-optional"><button type="button" className="care-text-button" aria-expanded={showTools} onClick={() => setShowTools(!showTools)}><Settings2 size={16}/>Agenda e acesso online (opcionais)</button>{showTools && <div className="care-optional-content"><p>Não é preciso configurar esses recursos para cadastrar consulentes e registrar atendimentos.</p><div className="care-actions">{(caps.view || caps.manage) && <button type="button" onClick={() => {setTab('agenda'); void choosePerson('');}}><CalendarDays size={16}/>Abrir agenda</button>}{caps.finance && <button type="button" onClick={() => {setTab('payments'); void choosePerson('');}}><Wallet size={16}/>Ver recebimentos</button>}{caps.owner && <><button type="button" onClick={() => setOperation({action: 'settings.save', title: 'Configurar agenda e portal', input: data.settings})}>Configurar horários e portal</button><a className="care-quiet-button" href={'/consulente/' + tenant + '/atendimentos'} target="_blank" rel="noreferrer">Abrir portal</a></>}</div></div>}</section>
    {operation && <CareOperationDialog key={operation.action + ':' + (operation.input.id || 'new')} operation={operation} stock={data.stock} people={data.people} appointments={data.appointments} busy={busy} externalError={error} onClose={() => setOperation(null)} onSave={saveOperation}/>}
  </div></div>;
}
