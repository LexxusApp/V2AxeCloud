import MemberSelfRegistrationInvite from '../../src/components/MemberSelfRegistrationInvite';
import ManualMemberRegistration from '../../src/components/ManualMemberRegistration';
import {manualMemberEnrollmentEnabled} from '../../lib/memberManualEnrollment';
import {request} from './remote/session';
import {refreshResource,isResourceWriting} from './remote/runtime';
import {memberSelfRegistrationEnabled} from '../../lib/memberSelfRegistration';
import {ReportActions} from './ReportActions';
import MemberPhoneInput from '../../src/components/MemberPhoneInput';
import PageLoading from '../shared/PageLoading';
import { supabase } from '../../src/lib/supabase';
import { previewSession } from './remote/session';
import MemberPasswordForm from '../../src/components/MemberPasswordForm';
import {CoAdminPermissionsDialog,type CoAdminPermissions,type CoAdminEntry} from './CoAdminPermissions';
import { financialToday } from './billing';
import { useCreateRequest } from './useCreateRequest';
import { useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, CalendarDays, Check, ChevronDown, ChevronRight, CircleAlert, Clock3, FileText, Mail, MessageCircle, MoreVertical, Pencil, Plus, RefreshCw, Search, Settings, ShieldCheck, StickyNote, Trash2, UserPlus, Users, Wallet, X } from 'lucide-react';
import './members.css';
import { financialMoney } from './finance';
import { type MonthlyCharge } from './billing';
import { LocalPdfLink } from './LocalAttachments';
import { houseDate, obligationStatus, type HouseObligation } from './house';
import { formatGiraDate, type DemoGira } from './giras';

type Seed = { name: string; role: string; initials: string; color: string; paid: boolean };
type Note = { id: string; text: string; date: string };
export type DemoMember = Seed & {
  id: string; registration: string; joined: string; birthday: string; email: string;
  display_birthday?: boolean; receive_birthday_greetings?: boolean; photoUrl?:string;
  phone: string; city: string; orixa: string; adjunto: string; feitura: string;
  monthlyExempt?: boolean;
  cpf?: string; status?: 'Ativo' | 'Pendente' | 'Inativo'; restrictions: string; hasApp: boolean; hasInvoice: boolean; notes: Note[];
};
export function createDemoMembers(seed: Seed[]): DemoMember[] {
  return seed.map((m, i) => ({ ...m, id: `demo-${i + 1}`, registration: `DEMO-${String(i + 1).padStart(4, '0')}`,
    joined: ['2022-03-12', '2024-06-08', '2021-08-21', '2026-09-05'][i % 4],
    birthday: i === 0 ? '1994-10-30' : '', email: i === 0 ? 'mariana@example.invalid' : '',
    phone: '', city: '', orixa: '', adjunto: '', feitura: '', restrictions: '',
    cpf: '', status: 'Ativo', hasApp: i !== 1 && i !== 3, hasInvoice: true, notes: [],
  }));
}
const isSameMemberId = (a?: string | null, b?: string | null) => Boolean(a && b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase());
const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const date = (s: string, options: Intl.DateTimeFormatOptions = {}) => s ? new Intl.DateTimeFormat('pt-BR', { ...options, timeZone: 'UTC' }).format(new Date(`${s}T12:00:00Z`)) : 'Não informado';
type Props = { obligations: HouseObligation[]; nextMeeting?: DemoGira; members: DemoMember[]; paid: string[]; charges: MonthlyCharge[]; renderFinance: (member: DemoMember) => ReactNode; createRequest: number; onCreateHandled: () => void; onChange: (members: DemoMember[], previousName?: string, nextName?: string) => void; onSendAccess:(id:string)=>Promise<void>; onNavigate: (id: string) => void };
type Mode = 'ready' | 'empty' | 'loading' | 'error';
type ProfileTab = 'info' | 'history' | 'finance' | 'notes';

function MonthlyBillingChoice({exempt,disabled,busy=false,onChange}:{exempt:boolean;disabled?:boolean;busy?:boolean;onChange:(value:boolean)=>void}) {
  return <fieldset className={`m-monthly-choice m-form-wide${exempt?' is-exempt':''}`} disabled={disabled}>
    <legend><Wallet size={18} aria-hidden="true"/>Mensalidade deste membro</legend>
    <div className="m-monthly-options" role="group" aria-label="Cobrança de mensalidade">
      <button type="button" aria-pressed={!exempt} onClick={()=>{if(exempt)onChange(false);}}><span className="m-monthly-dot"/ ><span><strong>Mensalidade ativa</strong><small>Gerar mensalidades automaticamente</small></span>{!exempt&&<Check size={18}/>}</button>
      <button type="button" aria-pressed={exempt} onClick={()=>{if(!exempt)onChange(true);}}><span className="m-monthly-dot"/><span><strong>Isento de mensalidade</strong><small>Sem novas cobranças e lembretes</small></span>{exempt&&<Check size={18}/>}</button>
    </div>
    <p>{busy?'Salvando opção de mensalidade…':exempt?'A isenção vale para as próximas mensalidades. Lançamentos anteriores continuam no financeiro.':'A cobrança segue o valor e o vencimento configurados para a casa. Você pode marcar este membro como isento.'}</p>
  </fieldset>;
}

function Portrait({ member, large = false }: { member: DemoMember; large?: boolean }) {
  const [failed,setFailed]=useState(false);useEffect(()=>setFailed(false),[member.photoUrl]);
  return <span className={`avatar ${member.color} ${large ? 'm-portrait-large' : ''}`} aria-hidden="true">{member.photoUrl&&!failed?<img src={member.photoUrl} alt="" style={{width:"100%",height:"100%",objectFit:"cover",borderRadius:"inherit"}} onError={()=>setFailed(true)}/>:member.initials}</span>;
}
function State({ title, text, action, onAction }: { title: string; text: string; action?: string; onAction?: () => void }) {
  return <div className="m-empty"><Users size={27} aria-hidden="true" /><h3>{title}</h3><p>{text}</p>{action && <button className="m-button secondary" onClick={onAction}>{action}<ArrowRight size={16} /></button>}</div>;
}
function Field({ label, value }: { label: string; value?: string }) {
  return <div><dt>{label}</dt><dd className={!value ? 'm-unfilled' : ''}>{value || 'Não informado'}</dd></div>;
}

export default function MembersPage({ obligations, members, nextMeeting, paid, charges, renderFinance, createRequest, onCreateHandled, onChange, onSendAccess, onNavigate }: Props) {
  const [deleting,setDeleting]=useState(false),[memberActionBusy,setMemberActionBusy]=useState(false),[memberActionError,setMemberActionError]=useState('');
  const [coAdmins, setCoAdmins] = useState<CoAdminEntry[]>([]);
  const [permissionMember,setPermissionMember] = useState<DemoMember|null>(null);
  const [coAdminBusy, setCoAdminBusy] = useState(false);
  const [cardFeedback, setCardFeedback] = useState('');
  const [cardError, setCardError] = useState('');
  const managementDetails = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if ((cardError || cardFeedback) && managementDetails.current) managementDetails.current.open = true; }, [cardError, cardFeedback]);
  const session = (() => { try { return previewSession(); } catch { return null; } })();
  const [manualOpen,setManualOpen]=useState(false);
  const canCreateManually=manualMemberEnrollmentEnabled(session?.tenantId,session?.userId);
  const isDelegatedCoAdmin = session?.profile?.is_co_admin === true || session?.profile?.cargo === 'Co-Administrador';
  const canManageCoAdmins = Boolean(session&&session.userId===session.tenantId) && !isDelegatedCoAdmin;
  const canEditMembers=!isDelegatedCoAdmin||session?.profile?.permissoes?.members==='gerenciar';

  const parseCoAdminList = (res: any) => {
    if (Array.isArray(res)) return res;
    if (Array.isArray(res?.data)) return res.data;
    return [];
  };

  const loadCoAdmins = async () => {
    if (!canManageCoAdmins) return;
    try {
      const { data, error } = await supabase.rpc('piloto_listar_coadministradores', { p_tenant: session!.tenantId });
      if(error)throw error;
      if (!error && data) {
        const list = parseCoAdminList(data);
        setCoAdmins(list.filter((r: any) => r.ativo));
        return true;
      }
    } catch (err) {
      setCardError('Não foi possível consultar os acessos. Recarregue a lista antes de editar permissões.');
      console.warn('[MembersPage] Falha ao carregar coadministradores:', err);
      return false;
    }
  };

  useEffect(() => {
    if (canManageCoAdmins) void loadCoAdmins();
  }, [canManageCoAdmins]);

  const openPermissions=async(member:DemoMember)=>{
    if(!canManageCoAdmins||coAdminBusy)return;
    setMenuOpenId(null);
    setCardError('');
    setCardFeedback('');
    setCoAdminBusy(true);
    try{if(await loadCoAdmins())setPermissionMember(member);}finally{setCoAdminBusy(false);}
  };
  const savePermissions=async(permissions:CoAdminPermissions,active:boolean)=>{
    if(!canManageCoAdmins||!permissionMember)throw new Error('Acesso não permitido.');
    setCoAdminBusy(true);
    try{
      const {data,error}=await supabase.rpc('piloto_salvar_permissoes_coadministrador',{
        p_tenant:session!.tenantId,
        p_filho_id:permissionMember.id,
        p_permissoes:permissions,
        p_ativo:active,
      });
      if(error||data?.ok!==true)throw error||new Error('O servidor não confirmou a alteração.');
      await loadCoAdmins();
      const message=active?'Permissões atualizadas com sucesso.':'Acesso delegado revogado.';
      setFeedback(message);
      setCardFeedback(message);
      setPermissionMember(null);
    }finally{setCoAdminBusy(false);}
  };
  const [targetMember, setTargetMember] = useState<DemoMember | null>(null);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('name');
  const [selected, setSelected] = useState<string | null>(null);
  const [profileTab, setProfileTab] = useState<ProfileTab>('info');
  const [mode, setMode] = useState<Mode>('ready');
  const [editor, setEditor] = useState<DemoMember | null>(null);
  const [inviteOpen,setInviteOpen]=useState(false);
  const [editorError, setEditorError] = useState('');
  const [accessOpen, setAccessOpen] = useState(false);
  const [note, setNote] = useState('');
  const [feedback, setFeedback] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const profileHeading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const previousRequest = useRef(createRequest);
  const returnFocusId = useRef<string | null>(null);
  const isEmpty = mode === 'empty';
  const records = isEmpty ? [] : members;
  const member = records.find(m => m.id === selected);
  const hasDebt = (m: DemoMember) => charges.some(c=>c.memberId===m.id&&c.status==='pending');
  const missing = (m: DemoMember) => !m.phone || !m.birthday;
  const withoutApp = records.filter(m => !m.hasApp);
  const debtors = records.filter(hasDebt);
  const birthdays = records.filter(m => m.status==='Ativo'&&m.display_birthday!==false&&m.birthday.slice(5,7)===financialToday().slice(5,7)).sort((a,b)=>a.birthday.slice(8,10).localeCompare(b.birthday.slice(8,10))); 
  const shown = records.filter(m => normalize(`${m.name} ${m.registration} ${m.role}`).includes(normalize(query)) && (filter === 'all' || filter === 'active' && (!m.status || m.status === 'Ativo') || filter === 'inactive' && m.status === 'Inativo' || filter === 'status-pending' && m.status === 'Pendente' || filter === 'debt' && hasDebt(m) || filter === 'app' && !m.hasApp || filter === 'data' && missing(m) || filter === 'birthday' && m.birthday.slice(5, 7) === financialToday().slice(5,7)))
    .sort((a, b) => sort === 'recent' ? b.joined.localeCompare(a.joined) || a.name.localeCompare(b.name, 'pt-BR') : sort === 'attention' ? Number(!b.hasApp) + Number(hasDebt(b)) - Number(!a.hasApp) - Number(hasDebt(a)) || a.name.localeCompare(b.name, 'pt-BR') : a.name.localeCompare(b.name, 'pt-BR'));

  useCreateRequest(createRequest, onCreateHandled, () => { if(canEditMembers)setInviteOpen(true); });
  useEffect(() => {
    if (selected) profileHeading.current?.focus({ preventScroll: true });
    else if (returnFocusId.current) {
      const target = document.getElementById(`m-row-${returnFocusId.current}`);
      if (target) target.focus({ preventScroll: true }); else listHeading.current?.focus({ preventScroll: true });
      returnFocusId.current = null;
    }
  }, [selected]);
  useEffect(() => { if (!feedback) return; const timer = setTimeout(() => setFeedback(''), 5000); return () => clearTimeout(timer); }, [feedback]);
  useEffect(() => {
    if (!menuOpenId) return;
    const onDismiss = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent && e.key === 'Escape') { setMenuOpenId(null); return; }
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.m-row-actions')) { setMenuOpenId(null); }
    };
    document.addEventListener('click', onDismiss);
    document.addEventListener('keydown', onDismiss);
    return () => {
      document.removeEventListener('click', onDismiss);
      document.removeEventListener('keydown', onDismiss);
    };
  }, [menuOpenId]);

  const openProfile = (m: DemoMember) => { setSelected(m.id); setProfileTab('info'); setNote(''); setFeedback(''); window.scrollTo({ top: 0, behavior: 'instant' }); };
  const back = () => { returnFocusId.current = selected; setSelected(null); setNote(''); setFeedback(''); };
  const edit = (m: DemoMember) => { if(!canEditMembers)return;opener.current = document.activeElement as HTMLElement; setEditor({ ...m }); setEditorError(''); };
  const filterList = (next: string) => { setFilter(next); setQuery(''); searchRef.current?.focus(); };
  const add = () => { if(canEditMembers)setInviteOpen(true); };
  const [savingMember, setSavingMember] = useState(false);
  // Reload the canonical member record when the leader views a profile.
  // Do not refresh while an edit or another member mutation is in progress.
  useEffect(()=>{
    if(!session || !selected || editor || savingMember || profileTab!=='info')return;
    const refresh=()=>{
      if(document.visibilityState==='visible' && navigator.onLine && !isResourceWriting('members'))
        void refreshResource('members').catch(()=>{});
    };
    refresh();
    const timer=window.setInterval(refresh,30000);
    window.addEventListener('focus',refresh);
    return()=>{window.clearInterval(timer);window.removeEventListener('focus',refresh);};
  },[session?.tenantId,selected,editor,savingMember,profileTab]);
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editor || savingMember) return;
    const old=members.find(m=>isSameMemberId(m.id,editor.id));
    if(!old){setEditorError('Novos membros entram pelo link de autocadastro. Use Convidar membro.');return;}
    const name=editor.name.trim().replace(/\s+/g,' ');
    if(name.length<3){setEditorError('Informe um nome com pelo menos 3 caracteres.');return;}
    if(members.some(m=>!isSameMemberId(m.id,editor.id)&&normalize(m.name)===normalize(name))){setEditorError('Já existe um membro com esse nome nesta casa.');return;}
    const email=(editor.email||'').trim().toLowerCase();
    if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){setEditorError('Informe um e-mail válido ou deixe o campo em branco.');return;}
    if(email&&members.some(m=>!isSameMemberId(m.id,editor.id)&&(m.email||'').trim().toLowerCase()===email)){setEditorError('Já existe um membro cadastrado com este e-mail nesta casa.');return;}
    const saved={...editor,name,email,initials:name.split(' ').slice(0,2).map(part=>part[0]).join('').toLocaleUpperCase('pt-BR')};
    setSavingMember(true);setEditorError('');
    try {
      if(JSON.stringify(saved)!==JSON.stringify(old))await onChange(members.map(m=>isSameMemberId(m.id,saved.id)?saved:m),old.name,saved.name);
    }catch(error){setEditorError(error instanceof Error?error.message:'Não foi possível salvar.');setSavingMember(false);return;}
    const message='Perfil atualizado.';
    setMode('ready');
    setEditor(null);
    setSelected(saved.id);
    setProfileTab('info');
    setFeedback(message);
    setSavingMember(false);
  };
  const [billingBusy,setBillingBusy]=useState(false),[billingError,setBillingError]=useState('');
  const changeMonthlyExemption=async(exempt:boolean)=>{
    if(!member||billingBusy||!canEditMembers)return;
    setBillingBusy(true);setBillingError('');
    try{await onChange(members.map(row=>row.id===member.id?{...row,monthlyExempt:exempt}:row));setFeedback(exempt?'Membro isento. Novas mensalidades e lembretes estão desativados.':'Mensalidade ativa. A geração seguirá o próximo vencimento.');}
    catch(error){setBillingError(error instanceof Error?error.message:'Não foi possível alterar a mensalidade.');}
    finally{setBillingBusy(false);}
  };
  const saveNote = async (event: FormEvent) => {
    event.preventDefault(); if (!member || !note.trim()) return;
    const item = { id: `note-${Date.now()}`, text: note.trim(), date: new Date().toISOString() };
    try { await onChange(members.map(m => m.id === member.id ? { ...m, notes: [item, ...m.notes] } : m)); } catch(error) {setFeedback(error instanceof Error?error.message:'Não foi possível salvar.');return;}
    setNote(''); setFeedback('Anotação confirmada pelo servidor.');
  };
  const dialogFocus = { onCloseAutoFocus: (event: Event) => { event.preventDefault(); if (opener.current?.isConnected) opener.current.focus({ preventScroll: true }); else (selected ? profileHeading : listHeading).current?.focus({ preventScroll: true }); } };

  return <div className={`members-stage${member && mode === 'ready' ? ' is-member-profile' : ''}`}>
    {manualOpen&&session&&canCreateManually&&<ManualMemberRegistration today={financialToday()} onClose={()=>setManualOpen(false)}
      onCreate={(requestId,childData)=>request('/api/children','POST',{tenantId:session.tenantId,requestId,childData})}
      onRegistered={result=>{setManualOpen(false);setFeedback(result.message);void refreshResource('members').catch(()=>setFeedback(result.message+' Atualize a corrente para consultar o cadastro.'));}}/>}
    {session&&canEditMembers&&<MemberSelfRegistrationInvite tenantId={session.tenantId} open={inviteOpen} onOpenChange={setInviteOpen} showTrigger={false}/>}
    {feedback && <div className="m-feedback" role="status"><Check size={17} />{feedback}</div>}
    {mode === 'loading' ? <PageLoading route="children"/> : mode === 'error' ? <section className="hs-state" role="alert"><h2>Não foi possível carregar a corrente.</h2><p>Tente novamente para consultar as informações.</p><button className="button secondary" onClick={() => setMode('ready')}>Tentar novamente</button></section> : member ? <>
      <div className="m-profile-context"><button className="m-back" onClick={back}><ArrowLeft size={17} />Voltar à corrente</button><span>Perfil do membro</span></div>
      <section className="m-profile" aria-labelledby="m-profile-name">
        <div className="m-identity"><Portrait member={member} large /><div><span className="m-status"><span />{member.status || 'Ativo'} na corrente</span><h2 ref={profileHeading} tabIndex={-1} id="m-profile-name">{member.name}</h2><p className="m-profile-role"><span>{member.role}</span>{coAdmins.some(c => c.filho_id === member.id) && <span className="m-tag amber">Responsável pelo sistema</span>}</p></div></div>
        <div className="m-profile-actions" role="group" aria-label="Ações do perfil"><button className="m-button" disabled={!canEditMembers} onClick={() => edit(member)}><Pencil size={16} />Editar perfil</button><button className="m-button secondary" disabled={!canEditMembers} onClick={() => { opener.current = document.activeElement as HTMLElement; setTargetMember(member); setMemberActionError(''); setAccessOpen(true); }}><MessageCircle size={17} />Senha e acesso</button><ReportActions kind="ficha-filho" id={member.id} label="Ficha em PDF"/><button className="m-button secondary m-profile-delete" aria-label="Excluir membro" title="Excluir membro" disabled={!canEditMembers} onClick={()=>{setTargetMember(member); setMemberActionError('');setDeleting(true);}}><Trash2 size={16}/><span>Excluir membro</span></button></div>
        <MonthlyBillingChoice exempt={member.monthlyExempt===true} disabled={!canEditMembers||billingBusy} busy={billingBusy} onChange={changeMonthlyExemption} />
        {billingError&&<p role="alert" className="m-form-error">{billingError}</p>}
        <dl className="m-identity-details"><Field label="Registro" value={member.registration} /><Field label="Na casa desde" value={date(member.joined)} /><Field label="Orixá de frente" value={member.orixa} /><Field label="Acesso ao app" value={member.hasApp ? 'Acesso disponível' : 'Ainda sem acesso'} /></dl>
      <div className="m-summary" aria-label="Resumo do membro">
        <div><ShieldCheck size={19} /><span>Dados cadastrais<strong>{missing(member) ? 'Completar cadastro' : 'Dados preenchidos'}</strong><small>{missing(member) ? 'Revise contato e nascimento' : 'Informações essenciais presentes'}</small></span></div>
        <div><Wallet size={19} /><span>Mensalidade<strong>{!member.hasInvoice ? 'Sem lançamento' : hasDebt(member) ? 'Em aberto' : 'Em dia'}</strong><small>{member.hasInvoice ? `${financialMoney(charges.filter(charge => charge.memberId === member.id && charge.status === 'pending').reduce((sum, charge) => sum + charge.totalCents, 0))} em aberto` : 'Nenhuma cobrança criada'}</small></span></div>
        <div><CalendarDays size={19} /><span>Próxima gira<strong>{nextMeeting ? formatGiraDate(nextMeeting, { day: 'numeric', month: 'long' }) : 'Sem agendamento'}</strong><small>{nextMeeting ? `${nextMeeting.title} · ${nextMeeting.time}` : 'Nenhum encontro na agenda'}</small></span></div>
      </div>
      </section>
      <div className="m-profile-nav" role="group" aria-label="Seções do perfil">{([{ id: 'info', name: 'Dados cadastrais', icon: Users }, { id: 'history', name: 'Evolução espiritual', icon: BookOpen }, { id: 'finance', name: 'Financeiro', icon: Wallet }, { id: 'notes', name: 'Anotações', icon: StickyNote }] as const).map(t => <button key={t.id} aria-pressed={profileTab === t.id} onClick={() => { setProfileTab(t.id); setFeedback(''); }}><t.icon size={17} />{t.name}</button>)}</div>
      {profileTab === 'info' && <div className="m-profile-grid m-member-profile-details">
        <section className="m-panel"><div className="m-section-head"><h3>Informações pessoais</h3><Pencil size={17} aria-hidden="true" /></div><dl className="m-fields"><Field label="Nome completo" value={member.name} /><Field label="Nascimento" value={member.birthday ? date(member.birthday) : ''} /><Field label="E-mail" value={member.email} /><Field label="Telefone / WhatsApp" value={member.phone} /><Field label="Endereço" value={member.city} /></dl><p className="m-help">Dados do cadastro da casa. Campos ausentes permanecem identificados.</p></section>
        <section className="m-panel"><h3>Vínculo com a casa</h3><dl className="m-fields"><Field label="Cargo / função" value={member.role} /><Field label="Data de entrada" value={date(member.joined)} /><Field label="Orixá de frente" value={member.orixa} /><Field label="Orixá adjuntó" value={member.adjunto} /><Field label="Data de feitura" value={member.feitura ? date(member.feitura) : ''} /><Field label="Quizilas e cuidados" value={member.restrictions} /></dl></section>
        {canManageCoAdmins && <details ref={managementDetails} className="m-panel m-profile-management">
          <summary><ShieldCheck size={21} aria-hidden="true"/><span><strong>Acesso de gestão</strong><small>Permissões para operar o painel da casa</small></span><span className={`m-tag ${coAdmins.some(c => c.filho_id === member.id) ? '' : 'neutral'}`}>{coAdmins.some(c => c.filho_id === member.id) ? 'Acesso ativo' : 'Acesso comum'}</span><ChevronDown size={18} className="m-management-chevron" aria-hidden="true"/></summary>
          <div className="m-management-body">
            <p>{coAdmins.some(c => c.filho_id === member.id)
              ? `${member.name} pode acessar somente as áreas e os níveis autorizados nas permissões de gestão.`
              : `Conceda a ${member.name} acesso operacional ao painel, conforme as permissões definidas pela zeladoria.`}</p>
            <p className="m-help">A titularidade, a assinatura e a exclusão da casa permanecem exclusivas do titular. O acesso de gestão pode ser revogado sem excluir o cadastro do membro.</p>
            <button type="button" className="m-button secondary" disabled={coAdminBusy} onClick={() => openPermissions(member)}><ShieldCheck size={16}/>{coAdminBusy ? 'Atualizando…' : coAdmins.some(c => c.filho_id === member.id) ? 'Editar permissões de gestão' : 'Configurar acesso de gestão'}</button>
            {cardFeedback && <p className="m-management-feedback" role="status"><Check size={16}/>{cardFeedback}</p>}
            {cardError && <p className="m-management-error" role="alert"><CircleAlert size={16}/>{cardError}</p>}
          </div>
        </details>}
      </div>}
      {profileTab === 'history' && <section className="m-panel"><h3>Evolução espiritual</h3><p className="m-section-description">Obrigações, documentos e a trajetória do membro na casa.</p>{obligations.some(i => i.memberId === member.id) ? <><ol className="m-obligation-list">{obligations.filter(i => i.memberId === member.id).sort((a, b) => a.date.localeCompare(b.date)).map(item => <li key={item.id}><span><strong>{item.title}</strong><small>{houseDate(item.date, item.time)} · Brasília</small>{item.attachment && <LocalPdfLink file={item.attachment} />}</span><span className={`m-tag ${obligationStatus(item) === 'late' ? 'amber' : ''}`}>{item.done ? 'Concluído' : obligationStatus(item) === 'late' ? 'Em atraso' : 'Programado'}</span></li>)}</ol><p className="m-help">Compromissos vinculados a este membro. Nenhum fundamento religioso foi preenchido automaticamente.</p><button className="m-button secondary" onClick={() => onNavigate('obligations')}>Abrir central de obrigações<ArrowRight size={16} /></button></> : <State title="Nenhuma obrigação registrada." text="As datas e os fundamentos devem ser definidos pela zeladoria. Nenhuma informação religiosa foi preenchida automaticamente." action="Ver central de obrigações" onAction={() => onNavigate('obligations')} />}</section>}
      {profileTab === 'finance' && <section className="m-panel"><div className="m-section-head"><div><h3>Mensalidades e consumo</h3><p className="m-section-description">Consulte as contribuições vinculadas a {member.name.split(' ')[0]}.</p></div><span className={`m-tag ${hasDebt(member) ? 'amber' : ''}`}>{member.hasInvoice ? hasDebt(member) ? 'Em aberto' : 'Em dia' : 'Sem lançamento'}</span></div>{renderFinance(member)}<div className="m-inline-actions"><button className="m-button secondary" onClick={() => onNavigate('financial-mensalidades')}>Abrir mensalidades<ArrowUpRight size={16} /></button><button className="m-button secondary" onClick={() => onNavigate('financial-cantina')}>Ver cantina<ArrowUpRight size={16} /></button></div></section>}
      {profileTab === 'notes' && <section className="m-panel"><div className="m-section-head"><div><h3>Anotações da zeladoria</h3><p className="m-section-description">Espaço reservado da gestão no sistema. As anotações são reservadas à zeladoria.</p></div><StickyNote size={20} /></div><form className="m-note-form" onSubmit={saveNote}><label htmlFor="m-note">Nova anotação</label><textarea id="m-note" rows={3} maxLength={1200} value={note} onChange={e => setNote(e.target.value)} placeholder="Escreva uma anotação da zeladoria…" /><div><small>{note.length}/1200 caracteres</small><button className="m-button" disabled={!note.trim()} type="submit"><Plus size={16} />Salvar no sistema</button></div></form><ol className="m-notes">{member.notes.map(n => <li key={n.id}><time dateTime={n.date}>{new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(n.date))} · Brasília</time><p>{n.text}</p></li>)}</ol>{!member.notes.length && <p className="m-help">Ainda não há anotações neste perfil.</p>}</section>}
    </> : <>
      {canEditMembers&&session&&memberSelfRegistrationEnabled(session.tenantId)&&<section className="m-panel" style={{marginBottom:16}}><div className="m-section-head"><div><h2>Convide a corrente</h2><p className="m-section-description">Compartilhe o convite. O membro confirma o celular, cria a própria senha e entra na casa.</p></div><div style={{display:'flex',flexWrap:'wrap',gap:8}}>{canCreateManually&&<button type="button" className="m-button secondary" onClick={()=>setManualOpen(true)}><Plus size={17}/>Novo membro</button>}<button type="button" className="m-button" onClick={add}><UserPlus size={17}/>Convidar membro</button></div></div></section>}
      <section className="m-overview" aria-label="Resumo da corrente">
        <button onClick={() => filterList('active')}><Users size={21} /><span>Ativos na corrente<strong>{records.filter(member => !member.status || member.status === 'Ativo').length}</strong></span><ArrowUpRight size={16} /></button>
        <button onClick={() => filterList('app')}><MessageCircle size={21} /><span>Ainda sem app<strong>{withoutApp.length}</strong></span><ArrowUpRight size={16} /></button>
        <button onClick={() => filterList('debt')}><Wallet size={21} /><span>Mensalidades em aberto<strong>{debtors.length}</strong></span><ArrowUpRight size={16} /></button>
        <button onClick={() => filterList('birthday')}><CalendarDays size={21} /><span>Aniversários deste mês<strong>{birthdays.length}</strong></span><ArrowUpRight size={16} /></button>
      </section>
      <div className="m-list-layout"><section className="m-panel m-list-panel" aria-labelledby="m-list-title"><div className="m-section-head"><div><h2 id="m-list-title" tabIndex={-1} ref={listHeading}>Corrente da casa</h2><p className="m-section-description">{shown.length} de {records.length} {records.length === 1 ? 'pessoa' : 'pessoas'} · Dados do sistema</p></div><div className="report-list-actions"><span className="m-tag">{records.filter(member => !member.status || member.status === 'Ativo').length} ativos</span><ReportActions kind="filhos" filters={{query,memberFilter:filter,sort}} label="Relatório PDF"/></div></div>
        <div className="m-controls"><label className="m-search"><Search size={18} /><input ref={searchRef} aria-label="Buscar membro" placeholder="Nome, registro ou função…" value={query} onChange={e => setQuery(e.target.value)} />{query && <button aria-label="Limpar busca de membros" onClick={() => { setQuery(''); searchRef.current?.focus(); }}><X size={16} /></button>}</label><label className="m-sort"><span className="sr-only">Ordenar membros</span><select aria-label="Ordenar membros" value={sort} onChange={e => setSort(e.target.value)}><option value="name">Nome A–Z</option><option value="recent">Mais recentes</option><option value="attention">Pedem atenção</option></select></label></div>
        <div className="m-filters" role="group" aria-label="Filtrar membros">{[{ id: 'all', label: 'Todos' }, { id: 'active', label: 'Ativos' }, { id: 'inactive', label: 'Inativos' }, { id: 'status-pending', label: 'Cadastro pendente' }, { id: 'debt', label: 'Mensalidade pendente' }, { id: 'app', label: 'Sem app' }, { id: 'data', label: 'Cadastro incompleto' }, ...(filter === 'birthday' ? [{ id: 'birthday', label: 'Aniversários' }] : [])].map(f => <button key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}</div>
        {shown.length ? <><div className="m-table-head" aria-hidden="true"><div className="m-table-head-cols"><span>Membro</span><span>Acesso ao app</span><span>Mensalidade</span></div><span /></div><ul className="m-rows">{shown.map((m, index) => {
          const isMenuOpen = menuOpenId === m.id;
          const isLastFew = index >= shown.length - 2 && shown.length > 2;
          return <li key={m.id} className="m-row-item">
            <button id={`m-row-${m.id}`} className="m-person-row" onClick={() => openProfile(m)} aria-label={`Abrir perfil de ${m.name}`}>
              <span className="m-person-name"><Portrait member={m} /><span><strong>{m.name}{m.monthlyExempt&&<span className="m-monthly-exempt-badge">Isento de mensalidade</span>}{coAdmins.some(c => c.filho_id === m.id) && <span className="m-tag amber" style={{ marginLeft: 8, padding: '2px 8px', fontSize: 11, fontWeight: 600, verticalAlign: 'middle' }} title="Responsável pelo Sistema">Responsável</span>}</strong><small>{m.role} · {m.registration}</small></span></span>
              <span className={`m-access ${!m.hasApp ? 'pending' : ''}`}><span />{m.hasApp ? 'Com acesso' : 'Sem app'}</span>
              <span className={`m-tag ${hasDebt(m) ? 'amber' : !m.hasInvoice ? 'neutral' : ''}`}>{!m.hasInvoice ? 'Sem lançamento' : hasDebt(m) ? 'Em aberto' : 'Em dia'}</span>
            </button>
            <div className="m-row-actions">
              <button
                type="button"
                className="m-action-trigger"
                aria-label={`Ações para ${m.name}`}
                aria-expanded={isMenuOpen}
                aria-haspopup="menu"
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  setMenuOpenId(prev => prev === m.id ? null : m.id);
                }}
              >
                <MoreVertical size={18} aria-hidden="true" />
              </button>
              {isMenuOpen && (
                <div role="menu" className={`m-action-menu ${isLastFew ? 'drop-up' : ''}`} onClick={(e) => e.stopPropagation()}>
                  {canManageCoAdmins && (
                    <button
                      type="button"
                      role="menuitem"
                      className="m-action-item"
                      disabled={coAdminBusy}
                      onClick={async (e) => {
                        e.stopPropagation();
                        setMenuOpenId(null);
                        openPermissions(m);
                      }}
                    >
                      <ShieldCheck size={15} aria-hidden="true" />
                      <span>{coAdmins.some(c => c.filho_id === m.id) ? 'Editar permissões' : 'Conceder acesso de gestão'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="m-action-item access"
                    disabled={!canEditMembers}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuOpenId(null);
                      opener.current = e.currentTarget as HTMLElement;
                      setTargetMember(m);
                      setMemberActionError('');
                      setAccessOpen(true);
                    }}
                  >
                    <MessageCircle size={15} aria-hidden="true" />
                    <span>Senha e acesso</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="m-action-item"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuOpenId(null);
                      edit(m);
                    }}
                  >
                    <Pencil size={15} aria-hidden="true" />
                    <span>Editar perfil</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="m-action-item danger"
                    disabled={!canEditMembers}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuOpenId(null);
                      opener.current = e.currentTarget as HTMLElement;
                      setTargetMember(m);
                      setMemberActionError('');
                      setDeleting(true);
                    }}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                    <span>Excluir</span>
                  </button>
                </div>
              )}
            </div>
          </li>;
        })}</ul></> : <State title={records.length ? 'Nenhum membro encontrado.' : 'A corrente começa com o primeiro cadastro.'} text={records.length ? 'Tente outro nome ou limpe os filtros para ver toda a corrente.' : 'Compartilhe o convite da casa. Cada membro confirma o celular e escolhe a própria senha.'} action={records.length ? 'Limpar filtros' : 'Convidar primeiro membro'} onAction={records.length ? () => { setQuery(''); setFilter('all'); searchRef.current?.focus(); } : add} />}
      </section>
      <aside className="m-side"><section className="m-panel"><span className="m-side-icon"><CircleAlert size={21} /></span><h3>Um cuidado por vez</h3><p>Confira o que ainda precisa de atenção na corrente.</p><button className="m-task" onClick={() => filterList('app')}><span><strong>{withoutApp.length} sem acesso ao app</strong><small>Revise os dados antes de enviar o convite.</small></span><ChevronRight size={17} /></button><button className="m-task" onClick={() => filterList('data')}><span><strong>{records.filter(missing).length} cadastros incompletos</strong><small>Contato e data de nascimento.</small></span><ChevronRight size={17} /></button><button className="m-task" onClick={() => filterList('debt')}><span><strong>{debtors.length} {debtors.length === 1 ? 'mensalidade em aberto' : 'mensalidades em aberto'}</strong><small>Acompanhe as contribuições da casa.</small></span><ChevronRight size={17} /></button></section>
        <section className="m-birthday"><CalendarDays size={21} /><h3>Aniversários deste mês</h3>{birthdays.length ? birthdays.map(m => <button key={m.id} onClick={() => openProfile(m)}><Portrait member={m} /><span><strong>{m.name}</strong><small>{date(m.birthday, { day: 'numeric', month: 'long' })}</small></span><ArrowUpRight size={16} /></button>) : <p>Nenhum aniversário informado neste mês.</p>}</section>
      </aside></div>
    </>}

    <Dialog.Root open={editor !== null} onOpenChange={open => { if (!open && !savingMember) setEditor(null); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content {...dialogFocus} className="dialog m-editor"><div className="dialog-heading"><Dialog.Title>Editar perfil</Dialog.Title><Dialog.Close asChild><button className="icon-button" aria-label="Fechar cadastro"><X size={21} /></button></Dialog.Close></div><Dialog.Description>Atualize os dados do membro. A senha é definida por ele pelo link de acesso.</Dialog.Description>{editor && <form onSubmit={save} className="m-editor-form">
      <label className="m-form-wide">Nome completo *<input required minLength={3} maxLength={80} aria-invalid={!!editorError} aria-describedby={editorError ? 'm-name-error' : undefined} value={editor.name} onChange={e => setEditor({ ...editor, name: e.target.value })} autoComplete="off" /></label>
      <MonthlyBillingChoice exempt={editor.monthlyExempt===true} disabled={savingMember} onChange={monthlyExempt=>setEditor({...editor,monthlyExempt})} />
      {!editor.id.startsWith('local-') && <label>Situação do membro<select value={editor.status || 'Ativo'} onChange={e => setEditor({ ...editor, status: e.target.value as DemoMember['status'] })}><option>Ativo</option><option>Pendente</option><option>Inativo</option></select></label>}<label>Cargo / função<input maxLength={60} value={editor.role} onChange={e => setEditor({ ...editor, role: e.target.value })} /></label><label>Data de entrada<input type="date" required value={editor.joined} onInput={e => setEditor({ ...editor, joined: e.currentTarget.value })} onChange={e => setEditor({ ...editor, joined: e.target.value })} /></label>
      <div className="bc-settings"><label><input type="checkbox" checked={editor.display_birthday!==false} onChange={e=>setEditor({...editor,display_birthday:e.target.checked})}/>Mostrar aniversário para a casa</label><label><input type="checkbox" checked={editor.receive_birthday_greetings!==false} onChange={e=>setEditor({...editor,receive_birthday_greetings:e.target.checked})}/>Receber parabéns automáticos</label></div>
      <label>Nascimento<input type="date" max={financialToday()} value={editor.birthday} onInput={e => setEditor({ ...editor, birthday: e.currentTarget.value })} onChange={e => setEditor({ ...editor, birthday: e.target.value })} /></label><label>E-mail (opcional)<input type="email" value={editor.email} onChange={e => setEditor({ ...editor, email: e.target.value.trim().toLowerCase() })} autoComplete="off" placeholder="membro@exemplo.com" /></label>
      <MemberPhoneInput key={editor.id} value={editor.phone} onChange={phone => setEditor({ ...editor, phone })} required={editor.id.startsWith('local-')} />
      {!editor.id.startsWith('local-') && <>
      <label>Endereço<input maxLength={80} value={editor.city} onChange={e => setEditor({ ...editor, city: e.target.value })} /></label>
      <label>Orixá de frente<input maxLength={60} value={editor.orixa} onChange={e => setEditor({ ...editor, orixa: e.target.value })} /></label><label>Orixá adjuntó<input maxLength={60} value={editor.adjunto} onChange={e => setEditor({ ...editor, adjunto: e.target.value })} /></label>
      <label>Data de feitura<input type="date" value={editor.feitura} onInput={e => setEditor({ ...editor, feitura: e.currentTarget.value })} onChange={e => setEditor({ ...editor, feitura: e.target.value })} /></label><label>Quizilas e cuidados<input maxLength={160} value={editor.restrictions} onChange={e => setEditor({ ...editor, restrictions: e.target.value })} /></label>
      </>}
      {editorError && <p id="m-name-error" className="m-form-error m-form-wide" role="alert">{editorError}</p>}<div className="m-form-footer m-form-wide"><p>O servidor confirma o cadastro. Mensalidades são lançadas separadamente no financeiro.</p><button type="submit" className="m-button" disabled={savingMember}><Check size={17} />{savingMember ? 'Salvando…' : 'Salvar no sistema'}</button></div>
    </form>}</Dialog.Content></Dialog.Portal></Dialog.Root>
    <Dialog.Root open={accessOpen} onOpenChange={open=>{if(!memberActionBusy){setAccessOpen(open);if(!open)setTargetMember(null);}}}><Dialog.Portal><Dialog.Overlay className="dialog-overlay"/><Dialog.Content {...dialogFocus} className="dialog"><div className="dialog-heading"><Dialog.Title>Senha e acesso do membro</Dialog.Title><Dialog.Close asChild><button className="icon-button" aria-label="Fechar acesso"><X size={20}/></button></Dialog.Close></div><Dialog.Description>Envie um link pelo WhatsApp para o próprio membro definir uma nova senha e entrar. O cadastro e o histórico são preservados.</Dialog.Description><div className="m-access-detail">{accessOpen && session && (targetMember||member) && <MemberPasswordForm key={(targetMember||member)!.id} memberId={(targetMember||member)!.id} tenantId={session.tenantId} login={(targetMember||member)!.email || (targetMember||member)!.phone || (targetMember||member)!.registration} />}<ShieldCheck size={27}/><strong>{(targetMember||member)?.name}</strong><p>{(targetMember||member)?.phone||'Cadastre o WhatsApp antes de enviar.'}</p>{memberActionError&&<p role="alert" className="m-form-error">{memberActionError}</p>}</div></Dialog.Content></Dialog.Portal></Dialog.Root>
    <Dialog.Root open={deleting} onOpenChange={open=>{if(!memberActionBusy){setDeleting(open);if(!open)setTargetMember(null);}}}><Dialog.Portal><Dialog.Overlay className="dialog-overlay"/><Dialog.Content {...dialogFocus} className="dialog"><div className="dialog-heading"><Dialog.Title>Excluir filho de santo?</Dialog.Title><Dialog.Close asChild><button className="icon-button" aria-label="Fechar exclusão"><X size={20}/></button></Dialog.Close></div><Dialog.Description>Você vai excluir o cadastro de {(targetMember||member)?.name} usando a mesma operação do sistema atual. A exclusão é definitiva. Se houver vínculos que impeçam a remoção, o servidor preservará o cadastro e mostrará o erro.</Dialog.Description>{memberActionError&&<p role="alert" className="m-form-error">{memberActionError}</p>}<fieldset className="m-profile-actions" disabled={!canEditMembers} style={{border:0,padding:0,margin:0}}><button className="m-button secondary" disabled={memberActionBusy} onClick={()=>{setDeleting(false);setTargetMember(null);}}>Manter membro</button><button className="m-button" disabled={memberActionBusy} onClick={async()=>{const active=targetMember||member;if(!active||memberActionBusy)return;setMemberActionBusy(true);setMemberActionError('');try{await onChange(members.filter(row=>row.id!==active.id));setDeleting(false);setTargetMember(null);if(selected===active.id)setSelected(null);setFeedback('Cadastro excluído pelo servidor.');}catch(error){setMemberActionError(error instanceof Error?error.message:'Não foi possível excluir.');}finally{setMemberActionBusy(false);}}}><Trash2 size={16}/>{memberActionBusy?'Excluindo…':'Excluir definitivamente'}</button></fieldset></Dialog.Content></Dialog.Portal></Dialog.Root>
    <CoAdminPermissionsDialog
      member={permissionMember?{id:permissionMember.id,name:permissionMember.name,email:permissionMember.email}:null}
      existing={coAdmins.find(item=>item.filho_id===permissionMember?.id)}
      busy={coAdminBusy}
      onClose={()=>setPermissionMember(null)}
      onSave={savePermissions}
    />
  </div>;
}
