import PageLoading from '../shared/PageLoading';
import {DashboardResource,type DashboardResourceState} from './DashboardResource';
import { useRef, useState, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  ArrowRight, ArrowUpRight, BookOpen, CalendarDays, Check, CheckCheck, ChevronDown,
  ChevronRight, CircleAlert, Clock3, Coffee, Eye, Flame, Images, Landmark, MapPin,
  Megaphone, MessageCircle, Package, Plus, Radar, ReceiptText, RefreshCw, Search,
  Settings, ShieldCheck, ShoppingBag, Sparkles, UserRoundCheck, Users, Wallet, X,
  type LucideIcon,
} from 'lucide-react';
import './dashboard.css';
import { nextGira, formatGiraDate, giraTimestamp, DEMO_TODAY, type DemoGira } from './giras';

type Member = { status?: string; id?: string; name: string; initials: string; color: string; paid: boolean; hasApp?: boolean; hasInvoice?: boolean };
type Mode = 'ready' | 'empty' | 'loading' | 'error';
type Detail = 'whatsapp' | 'radar' | 'attendance' | null;
export type Movement = { id: string; date: string; title: string; text: string; tab: string; icon: LucideIcon; kind?: 'pending' | 'future' };
export type LiveDashboard = { views7:number; whatsappClicks30:number; directoryClicks30:number; googleViews30:number; sent7:number; failed:number; setup:string[]; movements:Movement[] };
type Props = { birthdayCard?:ReactNode; resources?:Record<string,DashboardResourceState>; onReload?:(keys:string[])=>void; live?: LiveDashboard;
  houseName?: string; whatsappConnected?: boolean; radarPublished?: boolean;
  members: Member[];
  paid: string[]; pendingCount?: number; pendingCents?: number;
  preceito: boolean;
  giras: DemoGira[];
  onNavigate: (id: string) => void;
  onPreceito: () => void;
  onNewMovement: () => void;
};
const money = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const shortcuts = [
  { label: 'Corrente', description: 'Pessoas e acessos', icon: Users, tab: 'children' },
  { label: 'Giras', description: 'Agenda da casa', icon: CalendarDays, tab: 'calendar' },
  { label: 'Mensalidades', description: 'Contribuições', icon: Wallet, tab: 'financial-mensalidades' },
  { label: 'Cantina', description: 'Consumo e caderneta', icon: Coffee, tab: 'financial-cantina' },
  { label: 'Avisos', description: 'Falar com a corrente', icon: Megaphone, tab: 'mural' },
  { label: 'Galeria', description: 'Memórias da casa', icon: Images, tab: 'gallery' },
  { label: 'Almoxarifado', description: 'Insumos e estoque', icon: Package, tab: 'inventory' },
  { label: 'Biblioteca', description: 'Estudo e tradição', icon: BookOpen, tab: 'library' },
  { label: 'Loja', description: 'Produtos da casa', icon: ShoppingBag, tab: 'store' },
];
const setupSteps = [
  { id: 'house', label: 'Dados da casa', icon: Landmark, tab: 'settings' },
  { id: 'photo', label: 'Foto da casa', icon: Images, tab: 'settings' },
  { id: 'members', label: 'Corrente cadastrada', icon: Users, tab: 'children' },
  { id: 'pix', label: 'Mensalidade e Pix', icon: Wallet, tab: 'financial-configs' },
  { id: 'gira', label: 'Primeira gira', icon: CalendarDays, tab: 'calendar' },
  { id: 'radar', label: 'Perfil no Radar', icon: Radar, tab: 'radar' },
];

function Action({ children, icon: Icon, onClick, secondary = false, gold = false, className = '' }: { children: ReactNode; icon?: LucideIcon; onClick: () => void; secondary?: boolean; gold?: boolean; className?: string }) {
  return <button className={`d-action ${secondary ? 'secondary' : gold ? 'gold' : ''} ${className}`} onClick={onClick}>{Icon && <Icon size={17} aria-hidden="true" />}{children}</button>;
}
function Status({ children, tone = 'green' }: { children: ReactNode; tone?: 'green' | 'gold' | 'neutral' }) { return <span className={`d-status ${tone}`}>{children}</span>; }
function Head({ id, title, description, action }: { id?: string; title: string; description?: string; action?: ReactNode }) {
  return <div className="d-section-heading"><div><h2 id={id}>{title}</h2>{description && <p>{description}</p>}</div>{action}</div>;
}
function WhatsAppIcon() { return <img src="/whatsapp.svg" alt="" className="d-whatsapp-icon" />; }

export default function DashboardPage({ pendingCount, pendingCents, houseName = 'Minha casa', whatsappConnected = false, radarPublished = false, members, paid, preceito, giras, onNavigate, onPreceito, onNewMovement, live,resources,onReload,birthdayCard }: Props) {
  const [mode, setMode] = useState<Mode>('ready');
  const part=(label:string,keys:string[],children:ReactNode,className='')=><DashboardResource label={label} resources={keys} states={resources} onRetry={onReload} className={className}>{children}</DashboardResource>;
  const welcomeReady=!resources||(resources.members?.ready&&resources.preceito?.ready);
  const [reviewSetup, setReviewSetup] = useState(false);
  const [detail, setDetail] = useState<Detail>(null);
  const [timelineFilter, setTimelineFilter] = useState<'recent' | 'future'>('recent');
  const detailOpener = useRef<HTMLElement | null>(null);
  const isEmpty = mode === 'empty';
  const memberCount = isEmpty ? 0 : members.filter(member => !member.status || member.status === 'Ativo').length;
  const pending = isEmpty ? 0 : pendingCount ?? members.filter(m => m.hasInvoice !== false && !m.paid && !paid.includes(m.name)).length;
  const withoutApp = isEmpty ? 0 : members.filter(m => m.hasApp === false).length;
  const next = isEmpty ? undefined : nextGira(giras);
  const hasGira = !!next;
  const memberResponse = (m: Member) => m.id ? next?.responses[m.id] : undefined;
  const responses = isEmpty ? 0 : members.filter(m => memberResponse(m) === 'confirmed').length;
  const absences = isEmpty ? 0 : members.filter(m => memberResponse(m) === 'absent').length;
  const noResponse = memberCount - responses - absences;
  const daysToGira = next ? Math.round((+new Date(`${next.date}T12:00:00Z`) - +new Date(`${DEMO_TODAY}T12:00:00Z`)) / 86400000) : 0;
  const stepsDone = isEmpty ? 0 : live?.setup.length ?? 0;
  const setupComplete = stepsDone === 6;
  const showSteps = !setupComplete || reviewSetup;
  const preceitoActive = !isEmpty && preceito;
  const openDetail = (next: Detail) => { detailOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setDetail(next); };
  const time = (date: string) => new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).format(new Date(date));
  const dateLabel = (date: string) => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(date)).replace('.', '');

  const attention = isEmpty ? [] : [
    ...(pending ? [{ icon: Wallet, title: `${pending} ${pending === 1 ? 'mensalidade em aberto' : 'mensalidades em aberto'}`, text: `${money(isEmpty ? 0 : (pendingCents ?? 0) / 100)} aguardando pagamento.`, action: 'Ver cobranças', tone: 'gold', tab: 'financial-mensalidades' }] : []),
    ...(withoutApp ? [{ icon: Users, title: withoutApp === 2 ? 'Duas pessoas ainda sem acesso ao app' : `${withoutApp} ${withoutApp === 1 ? 'pessoa ainda sem acesso ao app' : 'pessoas ainda sem acesso ao app'}`, text: 'Confira os dados e os acessos da corrente.', action: 'Ver corrente', tone: 'blue', tab: 'children' }] : []),
  ];
  const events = isEmpty ? [] : [...(live?.movements || []), ...(next ? [{ id: `next-${next.id}`, date: giraTimestamp(next), title: next.title, text: `Encontro da corrente · ${next.place}.`, icon: CalendarDays, tab: 'calendar', kind: 'future' as const }] : [])]
    .filter(event => timelineFilter === 'future' ? event.kind === 'future' : event.kind !== 'future')
    .sort((a, b) => timelineFilter === 'future' ? +new Date(a.date) - +new Date(b.date) : +new Date(b.date) - +new Date(a.date));

  return <div className="dashboard-stage">
    {mode === 'loading' ? <PageLoading route="dashboard"/> : mode === 'error' ? <section className="d-data-state" role="alert"><span className="d-state-icon warning"><CircleAlert size={28} /></span><h2>Não foi possível carregar a Dashboard.</h2><p>Tente novamente para consultar os indicadores. Informações indisponíveis não são apresentadas como valores zerados.</p><Action icon={RefreshCw} onClick={() => setMode('ready')}>Tentar novamente</Action></section> : <>
      <section className="d-welcome" aria-labelledby="d-welcome-title"><div className="d-welcome-copy"><div className="d-house-sign"><Landmark size={17} /><span>{houseName}</span></div><h2 id="d-welcome-title">Bem-vindo, Zelador(a).</h2><p>{new Intl.DateTimeFormat('pt-BR', { dateStyle:'full', timeZone:'America/Sao_Paulo' }).format(new Date())}. {isEmpty ? 'Vamos preparar os primeiros movimentos da sua casa.' : 'Sua corrente e os próximos cuidados começam por aqui.'}</p><div className="d-welcome-status">{welcomeReady?<><span><Users size={14} />{memberCount} {memberCount === 1 ? 'pessoa na corrente' : 'pessoas na corrente'}</span><span><Flame size={14} />Preceito {preceitoActive ? 'ativo' : 'em repouso'}</span></>:<span>Atualizando seus indicadores…</span>}</div></div><div className="d-welcome-actions"><Action secondary icon={Users} onClick={() => onNavigate('children')}>{isEmpty ? 'Cadastrar corrente' : 'Ver corrente'}</Action><Action gold icon={Plus} onClick={onNewMovement}>Novo movimento</Action></div></section>

      <section className="d-kpis" aria-label="Indicadores principais da casa">
        {part('Corrente da casa',['members'], <button className="d-kpi d-kpi-people" onClick={() => onNavigate('children')}><span className="d-kpi-top"><span className="d-kpi-icon blue"><Users size={21} /></span><Status>{isEmpty ? 'Primeiros passos' : 'Corrente ativa'}</Status></span><span className="d-kpi-label">Corrente da casa</span><strong>{memberCount}</strong><span className="d-kpi-description">{memberCount === 1 ? 'pessoa ativa na corrente' : 'pessoas ativas na corrente'}</span><span className="d-kpi-bottom"><span>{isEmpty ? 'Cadastre a primeira pessoa' : `${memberCount - withoutApp} com acesso · ${withoutApp} sem app`}</span><ArrowUpRight size={16} /></span></button>,'d-kpi')}
        {part('Mensalidades',['finance'], <button className="d-kpi d-kpi-finance" onClick={() => onNavigate('financial-mensalidades')}><span className="d-kpi-top"><span className="d-kpi-icon gold"><Wallet size={21} /></span><Status tone={pending ? 'gold' : 'green'}>{pending ? 'Acompanhar' : 'Em dia'}</Status></span><span className="d-kpi-label">Mensalidades</span><strong>{pending}</strong><span className="d-kpi-description">{pending ? 'aguardando pagamento' : 'nenhuma cobrança pendente'}</span><span className="d-kpi-bottom"><span>{money(isEmpty ? 0 : (pendingCents ?? 0) / 100)} em aberto</span><ArrowUpRight size={16} /></span></button>,'d-kpi')}
        {birthdayCard}
        {part('WhatsApp da casa',['account','dashboardWhatsApp'], <button className="d-kpi d-kpi-whatsapp" onClick={() => openDetail('whatsapp')}><span className="d-kpi-top"><span className="d-kpi-icon sage"><WhatsAppIcon /></span><Status tone={isEmpty || !whatsappConnected ? 'neutral' : 'green'}>{isEmpty || !whatsappConnected ? 'Configurar' : <><span className="d-online-dot" />Conectado</>}</Status></span><span className="d-kpi-label">WhatsApp da casa</span><strong className="d-kpi-word">{isEmpty ? 'Não configurado' : whatsappConnected ? 'Conectado' : 'Desconectado'}</strong><span className="d-kpi-description">{isEmpty ? 'Prepare os avisos da corrente' : 'Avisos e lembretes da corrente'}</span><span className="d-kpi-bottom"><span>{isEmpty ? 'Conexão não consultada' : `${live?.sent7 ?? 0} confirmados nos envios recentes`}</span><ArrowUpRight size={16} /></span></button>,'d-kpi')}
      </section>

      <div className="d-features">{part('Próximo encontro',['giras', 'members'], <section className={`d-next-gira ${!hasGira ? 'd-next-empty' : ''}`} aria-labelledby="d-next-title">{hasGira && <img src="/dashboard/gira-caboclo.webp" alt="" className="d-gira-image" />}<div className="d-gira-inner"><div className="d-card-top"><span className="d-card-name"><CalendarDays size={17} />Próxima gira</span><Status tone={!hasGira ? 'neutral' : 'gold'}>{!hasGira ? 'Sem agendamento' : daysToGira === 0 ? 'Hoje' : `Em ${daysToGira} ${daysToGira === 1 ? 'dia' : 'dias'}`}</Status></div><h2 id="d-next-title">{!hasGira ? 'Dê início à agenda da casa.' : next!.title}</h2>{hasGira && <p className="d-gira-meta"><span><Clock3 size={15} />{formatGiraDate(next!, { day: 'numeric', month: 'long' })}, {next!.time}</span><span><MapPin size={15} />{next!.place}</span></p>}<p className="d-gira-text">{!hasGira ? 'Marque a data do próximo encontro para a corrente acompanhar.' : `${responses} de ${memberCount} pessoas já confirmaram. ${noResponse} ${noResponse === 1 ? 'resposta pendente' : 'respostas pendentes'}${absences ? ` e ${absences} ${absences === 1 ? 'ausência' : 'ausências'}` : ''} para organizar a corrente.`}</p>{hasGira && <button className="d-attendance" onClick={() => openDetail('attendance')}><span className="d-avatar-stack">{members.slice(0, 3).map(m => <span className={`avatar small ${m.color}`} key={m.name}>{m.initials}</span>)}</span><span><strong>{responses} confirmados</strong>Ver presenças<ChevronRight size={14} /></span></button>}<div className="d-gira-actions"><Action gold icon={!hasGira ? Plus : CalendarDays} onClick={() => onNavigate('calendar')}>{!hasGira ? 'Agendar gira' : 'Organizar gira'}<ArrowRight size={15} /></Action>{hasGira && <button className="d-dark-link" onClick={() => onNavigate('mural')}><Megaphone size={15} />Preparar aviso</button>}</div></div></section>,'')}
      {part('Presença no Radar',['dashboardRadar'], <section className="d-radar" aria-labelledby="d-radar-title"><div className="d-card-top"><span className="d-card-name"><Radar size={18} />Radar AxéCloud</span><Status tone={isEmpty || !radarPublished ? 'neutral' : 'green'}>{isEmpty || !radarPublished ? 'Não publicado' : 'Perfil publicado'}</Status></div><div className="d-radar-body"><div><h2 id="d-radar-title">{isEmpty || !radarPublished ? 'Sua casa também pode estar no mapa.' : 'Sua casa está no mapa.'}</h2><p>{isEmpty || !radarPublished ? 'Prepare o perfil público e facilite o encontro com novos consulentes.' : 'Consulentes próximos podem conhecer seu terreiro e falar com a casa.'}</p></div><div className="d-map" role="img" aria-label="Mapa ilustrativo da localização, sem endereço real"><span className="d-map-park park-one" /><span className="d-map-park park-two" /><span className="d-map-street street-one" /><span className="d-map-street street-two" /><span className="d-map-street street-three" /><span className="d-map-range" /><span className="d-map-house"><Landmark size={18} /></span><span className="d-map-visitor"><MapPin size={15} /></span><small>Mapa ilustrativo</small></div></div><div className="d-radar-stats"><div><span><Eye size={16} />Visitas ao perfil</span><strong>{isEmpty ? 0 : live?.views7 ?? 0}</strong><small>Últimos 7 dias</small></div><div><span><MessageCircle size={16} />Cliques no WhatsApp</span><strong>{isEmpty ? 0 : live?.whatsappClicks30 ?? 0}</strong><small>Últimos 30 dias</small></div></div><div className="d-radar-footer"><button onClick={() => openDetail('radar')}>{isEmpty ? 'Preparar perfil' : 'Ver desempenho no Radar'}<ArrowUpRight size={17} /></button>{!isEmpty && <span><MapPin size={13} />Perfil público da casa</span>}</div></section>,'')}</div>

      {part('Preceito da corrente',['preceito'], <section className={`d-preceito ${preceitoActive ? 'is-active' : ''}`} aria-labelledby="d-preceito-title"><span className="d-flame"><Flame size={28} /></span><div className="d-preceito-copy"><div><h2 id="d-preceito-title">Preceito da corrente</h2><Status tone={preceitoActive ? 'green' : 'neutral'}>{preceitoActive ? 'Ciclo ativo' : 'Em repouso'}</Status></div><h3>{preceitoActive ? 'A corrente está em preceito.' : 'A corrente está em repouso.'}</h3><p>{preceitoActive ? 'Os cuidados do próximo encontro estão ativos.' : 'Nenhum ciclo ativo. Inicie os cuidados quando a casa estiver pronta para o próximo movimento.'}</p></div><Action secondary icon={Flame} onClick={onPreceito}>{preceitoActive ? 'Gerenciar ciclo' : 'Iniciar preceito'}<ArrowRight size={16} /></Action></section>,'')}

      <div className="d-care-grid">{part('O que pede atenção',['members', 'finance'], <section className="d-panel d-attention" aria-labelledby="d-attention-title"><Head id="d-attention-title" title="O que pede atenção" description="Só o que a casa precisa olhar agora." action={<span className="d-count">{attention.length}</span>} />{attention.length ? <div className="d-attention-list">{attention.map(a => <button className="d-attention-row" key={a.title} onClick={() => onNavigate(a.tab)}><span className={`d-row-icon ${a.tone}`}><a.icon size={19} /></span><span className="d-attention-copy"><strong>{a.title}</strong><small>{a.text}</small></span><span className="d-row-action">{a.action}<ChevronRight size={15} /></span></button>)}</div> : <div className="d-inline-empty"><CheckCheck size={28} /><h3>Nada pede atenção agora.</h3><p>Quando houver novos movimentos, os cuidados aparecem aqui.</p></div>}</section>,'')}<section className="d-panel d-shortcuts" aria-labelledby="d-shortcuts-title"><Head id="d-shortcuts-title" title="Onde cuidar" description="Atalhos para as rotinas da casa." /><div className="d-shortcut-grid">{shortcuts.map(s => <button key={s.tab} onClick={() => onNavigate(s.tab)}><span><s.icon size={20} /><ArrowUpRight size={14} /></span><strong>{s.label}</strong><small>{s.description}</small></button>)}</div></section></div>

      {part('Ativação da casa',['members','giras','account','pix','dashboardRadar'], <section className={`d-panel d-setup ${setupComplete && !reviewSetup ? 'is-complete' : ''}`} aria-labelledby="d-setup-title"><div className="d-setup-heading"><span className={`d-setup-icon ${setupComplete ? 'done' : ''}`}>{setupComplete ? <CheckCheck size={24} /> : <Landmark size={23} />}</span><div><h2 id="d-setup-title" tabIndex={-1}>{setupComplete ? 'Sua casa está pronta para o dia a dia.' : 'Ativação do terreiro'}</h2><p>{setupComplete ? '6 de 6 passos concluídos. Agora, siga cuidando da corrente.' : `${stepsDone} de 6 passos concluídos. ${isEmpty ? 'Comece pelos dados da casa.' : 'Revise as etapas pendentes para completar a configuração.'}`}</p></div>{setupComplete ? <button className="d-text-link" aria-expanded={reviewSetup} onClick={() => setReviewSetup(!reviewSetup)}>{reviewSetup ? 'Recolher etapas' : 'Rever etapas'}<ChevronDown size={16} /></button> : <strong className="d-setup-percentage">{Math.round(stepsDone / 6 * 100)}<small>%</small></strong>}</div>{showSteps && <><div className="d-setup-progress" role="progressbar" aria-label="Ativação do terreiro" aria-valuemin={0} aria-valuemax={6} aria-valuenow={stepsDone} aria-valuetext={`${stepsDone} de 6 passos concluídos`}><span style={{ width: `${stepsDone / 6 * 100}%` }} /></div><ol className="d-setup-steps">{setupSteps.map(step => { const done = !isEmpty && !!live?.setup.includes(step.id); return <li key={step.id}><button className={done ? 'done' : ''} onClick={() => onNavigate(step.tab)}><span>{done ? <Check size={14} /> : <step.icon size={16} />}</span>{step.label}{!done && <ArrowUpRight size={13} />}</button></li>; })}</ol>{!setupComplete && <div className="d-setup-bottom"><p>{isEmpty ? 'Cada passo prepara uma parte da rotina.' : 'Uma identidade para os membros reconhecerem sua casa.'}</p><Action secondary icon={isEmpty ? Plus : Images} onClick={() => onNavigate('settings')}>{isEmpty ? 'Começar configuração' : 'Adicionar foto da casa'}</Action></div>}</>}</section>,'')}

      {part('Últimos movimentos',['members','finance','giras'], <section className="d-panel d-timeline" aria-labelledby="d-timeline-title"><Head id="d-timeline-title" title="Linha do tempo" description="Os movimentos da casa, com data e horário." action={<div className="d-filter" aria-label="Filtrar movimentos"><button aria-pressed={timelineFilter === 'recent'} onClick={() => setTimelineFilter('recent')}>Recentes</button><button aria-pressed={timelineFilter === 'future'} onClick={() => setTimelineFilter('future')}>Próximos</button></div>} />{events.length ? <ol className="d-events">{events.slice(0, 5).map(event => <li key={event.id}><time dateTime={event.date}><strong>{dateLabel(event.date)}</strong><span>{time(event.date)}</span></time><span className={`d-event-point ${event.kind || ''}`}><event.icon size={17} /></span><button onClick={() => onNavigate(event.tab)}><span><strong>{event.title}</strong><small>{event.text}</small></span><span className="d-event-action">{event.kind === 'pending' ? 'Conferir' : event.kind === 'future' ? 'Ver gira' : 'Ver detalhes'}<ArrowUpRight size={15} /></span></button></li>)}</ol> : <div className="d-inline-empty"><Clock3 size={29} /><h3>{timelineFilter === 'future' ? 'Nenhum encontro agendado.' : 'A história da casa começa aqui.'}</h3><p>{timelineFilter === 'future' ? 'Marque uma gira para a corrente acompanhar.' : 'Os próximos registros vão aparecer nesta linha do tempo.'}</p><Action secondary onClick={() => onNavigate(timelineFilter === 'future' ? 'calendar' : 'children')}>{timelineFilter === 'future' ? 'Abrir agenda' : 'Cadastrar corrente'}</Action></div>}<p className="d-timeline-note"><Clock3 size={12} />Horários de Brasília. Registros da sua casa.</p></section>,'')}
    </>}


    <Dialog.Root open={detail !== null} onOpenChange={open => { if (!open) setDetail(null); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="dialog d-detail-dialog" onCloseAutoFocus={event => { event.preventDefault(); if (detailOpener.current?.isConnected) detailOpener.current.focus({ preventScroll: true }); else document.getElementById('d-setup-title')?.focus({ preventScroll: true }); }}><div className="dialog-heading"><Dialog.Title>{detail === 'whatsapp' ? 'WhatsApp da casa' : detail === 'radar' ? 'Presença no Radar' : detail === 'attendance' ? 'Presenças da próxima gira' : 'Uma foto para a sua casa'}</Dialog.Title><Dialog.Close asChild><button className="icon-button" aria-label="Fechar detalhes"><X size={20} /></button></Dialog.Close></div><Dialog.Description>{detail === 'whatsapp' ? 'Estado do canal oficial e histórico registrado no sistema.' : detail === 'radar' ? 'Indicadores registrados no perfil público da casa.' : detail === 'attendance' ? next ? `${next.title}, ${formatGiraDate(next, { dateStyle: 'long' })}, às ${next.time}.` : 'Nenhuma gira agendada.' : 'Veja como a Dashboard se reorganiza depois que a ativação é concluída.'}</Dialog.Description>
        {detail === 'whatsapp' && <div className="d-detail-content"><div className="d-connection"><span className="d-kpi-icon sage"><WhatsAppIcon /></span><div><strong>{isEmpty ? 'Conexão não consultada' : whatsappConnected ? 'WhatsApp conectado' : 'WhatsApp desconectado'}</strong><p>{isEmpty || !whatsappConnected ? 'O canal está indisponível. Revise as configurações antes de enviar avisos.' : 'Canal oficial disponível. Consulte os disparos nas configurações.'}</p></div></div>{!isEmpty && <dl className="d-detail-stats"><div><dt>Confirmados na consulta dos últimos 7 dias</dt><dd>{live?.sent7 ?? 0}</dd></div><div><dt>Envios para revisar</dt><dd>{live?.failed ?? 0}</dd></div></dl>}<Action secondary icon={Settings} onClick={() => { setDetail(null); onNavigate('settings'); }}>Ver configurações</Action></div>}
      {detail === 'radar' && <div className="d-detail-content"><dl className="d-detail-stats"><div><dt>Visualizações do perfil · 7 dias</dt><dd>{isEmpty ? 0 : live?.views7 ?? 0}</dd></div><div><dt>Interações pelo mapa · 30 dias</dt><dd>{isEmpty ? 0 : live?.directoryClicks30 ?? 0}</dd></div><div><dt>Visualizações pelo Google · 30 dias</dt><dd>{isEmpty ? 0 : live?.googleViews30 ?? 0}</dd></div><div><dt>Cliques no WhatsApp · 30 dias</dt><dd>{isEmpty ? 0 : live?.whatsappClicks30 ?? 0}</dd></div></dl><p className="d-detail-note">Cada indicador tem seu próprio período; as contagens representam ações diferentes.</p><Action secondary onClick={() => { setDetail(null); onNavigate('radar'); }}>Abrir módulo Radar<ArrowUpRight size={16} /></Action></div>}
      {detail === 'attendance' && <div className="d-detail-content"><ul className="d-presence-list">{members.map(m => <li key={m.name}><span className={`avatar small ${m.color}`}>{m.initials}</span><strong>{m.name}</strong><Status tone={memberResponse(m) === 'confirmed' ? 'green' : 'neutral'}>{memberResponse(m) === 'confirmed' ? 'Confirmado' : memberResponse(m) === 'absent' ? 'Ausência' : 'Sem resposta'}</Status></li>)}</ul><Action secondary onClick={() => { setDetail(null); onNavigate('calendar'); }}>Organizar na agenda<ArrowRight size={16} /></Action></div>}
    </Dialog.Content></Dialog.Portal></Dialog.Root>
  </div>;
}
