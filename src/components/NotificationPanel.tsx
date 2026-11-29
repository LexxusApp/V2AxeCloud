import {openReceiptInbox,receiptRequest,RECEIPT_UPDATED} from '../lib/receiptReviewClient';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Bell,
  BookOpen,
  CalendarDays,
  Check,
  CheckCheck,
  CreditCard,
  Flame,
  HandHeart,
  Info,
  LifeBuoy,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../lib/utils';
import { supabase } from '../lib/supabase';
import { authFetch } from '../lib/authenticatedFetch';
import { openSupportTicket } from '../lib/supportNavigation';
import { fetchMinhasParticipacoes } from '../lib/giraOperations';
import { resolveStoreTenantPk } from '../lib/resolveStoreTenantPk';
import { loadObrigacoesSeen } from '../hooks/useObrigacoesUnread';
import { isPaidMensalidadeFinanceRow } from '../lib/mensalidadeFinanceRow';
import { useNotificationInbox } from '../hooks/useNotificationInbox';
import { useSupportRealtime } from '../hooks/useSupportRealtime';
import { canonicalNotificationId, notificationDay, notificationDisplayDate, notificationInstant, formatNotificationDate, sortNotificationDates } from '../lib/notificationInbox';
import {
  GIRA_REMINDER_FEATURE_NOTIF_ID,
  GiraReminderFeatureModal,
  requestOpenGiraReminderConfig,
} from './gira/GiraReminderFeatureModal';
import { CompleteWhatsAppModal } from './CompleteWhatsAppModal';

export const COMPLETE_WHATSAPP_NOTIF_ID = 'account_complete_whatsapp_v1';

export interface AppNotification {
  id: string;
  type: 'birthday' | 'payment' | 'reza' | 'event' | 'obligation' | 'store' | 'wafail' | 'library' | 'system' | 'trial' | 'info' | 'support';
  title: string;
  body: string;
  read: boolean;
  created_at: string;
  dateLabel?: string;
  ticketId?: string;
  target?: string;
}

interface NotificationPanelProps {
  tenantData?: {
    tenant_id?: string | null;
    expires_at?: string | null;
    is_trial?: boolean;
    plan?: string | null;
    status?: string | null;
    nome?: string | null;
    cargo?: string | null;
    whatsapp_missing?: boolean;
  } | null;
  userRole?: string | null;
  userId?: string | null;
  onNavigate?: (tab: string) => void;
  /** `inline` = preso no header mobile; `fixed` = flutuante (desktop). */
  placement?: 'fixed' | 'inline';
  variant?: 'default' | 'dashboard';
}

const TYPE_META: Record<
  AppNotification['type'],
  { icon: ReactNode; label: string; iconClass: string; surfaceClass: string }
> = {
  birthday:{icon:<Sparkles className="h-4 w-4"/>,label:'Aniversário',iconClass:'text-violet-300',surfaceClass:'border-violet-400/20 bg-violet-400/10'},
  support: {
    icon: <LifeBuoy className="h-4 w-4" />, label: 'Suporte',
    iconClass: 'text-emerald-300', surfaceClass: 'border-emerald-400/20 bg-emerald-400/10',
  },
  payment: {
    icon: <CreditCard className="h-4 w-4" />,
    label: 'Mensalidade',
    iconClass: 'text-emerald-300',
    surfaceClass: 'border-emerald-400/20 bg-emerald-400/10',
  },
  reza: {
    icon: <HandHeart className="h-4 w-4" />,
    label: 'Pedido de reza',
    iconClass: 'text-rose-300',
    surfaceClass: 'border-rose-400/20 bg-rose-400/10',
  },
  event: {
    icon: <CalendarDays className="h-4 w-4" />,
    label: 'Gira',
    iconClass: 'text-cyan-300',
    surfaceClass: 'border-cyan-400/20 bg-cyan-400/10',
  },
  obligation: {
    icon: <Flame className="h-4 w-4" />,
    label: 'Obrigação',
    iconClass: 'text-amber-300',
    surfaceClass: 'border-amber-400/20 bg-amber-400/10',
  },
  store: {
    icon: <ShoppingBag className="h-4 w-4" />,
    label: 'Loja',
    iconClass: 'text-violet-300',
    surfaceClass: 'border-violet-400/20 bg-violet-400/10',
  },
  wafail: {
    icon: <AlertTriangle className="h-4 w-4" />,
    label: 'Falha de envio',
    iconClass: 'text-red-300',
    surfaceClass: 'border-red-400/20 bg-red-400/10',
  },
  library: {
    icon: <BookOpen className="h-4 w-4" />,
    label: 'Biblioteca',
    iconClass: 'text-sky-300',
    surfaceClass: 'border-sky-400/20 bg-sky-400/10',
  },
  system: {
    icon: <Sparkles className="h-4 w-4" />,
    label: 'Atualização',
    iconClass: 'text-amber-300',
    surfaceClass: 'border-amber-400/20 bg-amber-400/10',
  },
  trial: {
    icon: <CalendarDays className="h-4 w-4" />,
    label: 'Período de teste',
    iconClass: 'text-amber-300',
    surfaceClass: 'border-amber-400/20 bg-amber-400/10',
  },
  info: {
    icon: <Info className="h-4 w-4" />,
    label: 'Informação',
    iconClass: 'text-slate-300',
    surfaceClass: 'border-white/10 bg-white/[0.05]',
  },
};

const LIST_CAP = 30;
function formatBRL(value: unknown): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    Number(value) || 0,
  );
}

function formatDay(dateStr: string): string {
  const date = new Date(`${String(dateStr).slice(0, 10)}T12:00:00`);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('pt-BR');
}

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

function dateStrPlusDays(days: number): string {
  return notificationDay(days);
}

function eventTimestamp(event: { created_at?: unknown }): string {
  return notificationInstant(event.created_at) || '';
}

function notificationTarget(type: AppNotification['type'], isFilho: boolean): string {
  switch (type) {
    case 'birthday':return isFilho?'home':'dashboard';
    case 'payment':
      return 'financial';
    case 'reza':
      return 'atendimentos';
    case 'event':
      return 'calendar';
    case 'obligation':
      return isFilho ? 'obrigacoes' : 'children';
    case 'store':
      return 'store';
    case 'wafail':
      return 'settings';
    case 'library':
      return 'library';
    case 'system':
      return 'calendar';
    case 'trial':
      return 'dashboard';
    default:
      return isFilho ? 'profile' : 'dashboard';
  }
}

type RawNotification = Omit<AppNotification, 'read'>;

async function loadHouseNotifications(tenantId: string): Promise<RawNotification[]> {
  const response = await authFetch(`/api/notifications?tenantId=${encodeURIComponent(tenantId)}&limit=100`);
  const result = await response.json();
  if (!response.ok || !Array.isArray(result.data)) throw new Error('Não foi possível carregar os avisos da casa.');
  return result.data.map((row: { id: string; tipo: string; mensagem: string; created_at: string }) => {
    const confirmation = row.tipo === 'gira_presenca_confirmada';
    const request = row.tipo === 'gira_presenca_solicitada';
    const library = row.tipo === 'biblioteca_duvida';
    return {
      id: `aviso:${row.id}`,
      type: confirmation || request ? 'event' : library ? 'library' : 'info',
      title: confirmation ? 'Presença confirmada na gira' : request ? 'Pedido de presença na gira' : library ? 'Dúvida na biblioteca' : 'Aviso da casa',
      body: row.mensagem || '', created_at: row.created_at,
    };
  });
}

async function loadSupportNotifications(): Promise<RawNotification[]> {
  const response = await authFetch('/api/v1/support/notifications');
  const result = await response.json();
  if (!response.ok || !Array.isArray(result.data)) throw new Error('Não foi possível carregar os avisos do suporte.');
  return result.data;
}

function buildTrialFollowup(tenantData: NotificationPanelProps['tenantData']): RawNotification | null {
  if (tenantData?.is_trial !== true || !tenantData.expires_at) return null;
  const expiresAt = new Date(tenantData.expires_at).getTime();
  if (!Number.isFinite(expiresAt)) return null;
  const daysRemaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 86_400_000));
  const createdAt = ''; // Discovery time is persisted once in the account inbox.

  if (daysRemaining <= 3) {
    return {
      id: 'trial_followup_decision',
      type: 'trial',
      title: daysRemaining === 0 ? 'Seu teste termina hoje' : `Seu teste termina em ${daysRemaining} dia${daysRemaining === 1 ? '' : 's'}`,
      body: 'Revise o que sua casa já organizou e escolha como deseja continuar, sem perder os dados cadastrados.',
      created_at: createdAt,
    };
  }
  if (daysRemaining <= 7) {
    return {
      id: 'trial_followup_last_week',
      type: 'trial',
      title: 'Última semana do seu teste',
      body: 'Use estes dias para testar uma rotina completa: corrente, mensalidade e próxima gira.',
      created_at: createdAt,
    };
  }
  if (daysRemaining <= 15) {
    return {
      id: 'trial_followup_midpoint',
      type: 'trial',
      title: 'Como está a organização da sua casa?',
      body: 'Você não precisa configurar tudo. Conclua os três primeiros passos e chame o suporte se travar.',
      created_at: createdAt,
    };
  }
  return {
    id: 'trial_followup_start',
    type: 'trial',
    title: 'Comece pelo essencial',
    body: 'Cadastre uma pessoa, configure a mensalidade e marque uma gira. O painel acompanha cada passo.',
    created_at: createdAt,
  };
}

function sourcesPartial(results: PromiseSettledResult<any>[]) {
  const failed = results.filter(result => result.status === 'rejected' || result.value?.error).length;
  if (failed === results.length) throw new Error('Não foi possível atualizar as notificações.');
  return failed > 0;
}
type LoadedNotifications = { items: RawNotification[]; partial: boolean };

/** Fontes do sino do zelador: mensalidades pagas, pedidos de reza, lembretes de
 *  gira e obrigação, pedidos da loja e falhas de envio de WhatsApp. */
async function loadZeladorNotifications(
  tenantId: string,
  userId: string | null,
): Promise<LoadedNotifications> {
  const today = notificationDay();

  const [pagamentos, rezas, giras, obrigacoes, pedidosLoja, falhasEnvio] = await Promise.allSettled([
    supabase
      .from('financeiro')
      .select('id, descricao, valor, created_at, categoria, tipo, status')
      .eq('tenant_id', tenantId)
      .eq('tipo', 'entrada')
      .eq('categoria', 'Mensalidade')
      .gte('created_at', isoDaysAgo(14))
      .order('created_at', { ascending: false })
      .limit(20),
    authFetch(`/api/v1/atendimentos/pedidos-reza?tenantId=${encodeURIComponent(tenantId)}`).then(
      async (response) => {
        const json = await response.json();
        if (!response.ok) throw new Error(json.error || 'Erro ao carregar pedidos de reza');
        return Array.isArray(json.data) ? json.data : [];
      },
    ),
    authFetch(
      `/api/events?tenantId=${encodeURIComponent(tenantId)}&start=${today}&end=${dateStrPlusDays(7)}&scope=calendar`,
    ).then(async (response) => {
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Erro ao carregar giras');
      return Array.isArray(json.data) ? json.data : [];
    }),
    supabase
      .from('calendario_axe')
      .select('id, titulo, data, hora, created_at')
      .eq('tenant_id', tenantId)
      .eq('tipo', 'Obrigação')
      .gte('data', today)
      .lte('data', dateStrPlusDays(14))
      .order('data', { ascending: true })
      .limit(5),
    resolveStoreTenantPk({ tenantIdFromContext: tenantId, fallbackUserId: userId }).then(
      async (pk) => {
        if (!pk) return [];
        const { data } = await supabase
          .from('loja_pedidos')
          .select('id, created_at, filho_nome, tipo, valor_total')
          .eq('tenant_id', pk)
          .gte('created_at', isoDaysAgo(14))
          .order('created_at', { ascending: false })
          .limit(5);
        return data || [];
      },
    ),
    supabase
      .from('whatsapp_logs')
      .select('id, tipo, telefone, created_at')
      .eq('tenant_id', tenantId)
      .eq('status', 'failed')
      .gte('created_at', isoDaysAgo(7))
      .order('created_at', { ascending: false })
      .limit(5),
  ]);

  const partial = sourcesPartial([pagamentos, rezas, giras, obrigacoes, pedidosLoja, falhasEnvio]);
  const items: RawNotification[] = [];

  if (pagamentos.status === 'fulfilled') {
    (pagamentos.value.data || [])
      .filter((row) => {
        // Cobrança em aberto (vencimento) nunca vira "Mensalidade paga" no sino.
        if (/\(vencimento/i.test(String(row.descricao || ''))) return false;
        const st = String((row as { status?: string }).status || '').toLowerCase();
        if (st === 'pendente' || st === 'pending' || st === 'atrasado' || st === 'overdue') {
          return false;
        }
        return isPaidMensalidadeFinanceRow(row as Record<string, unknown>);
      })
      .slice(0, 5)
      .forEach((row) => {
        items.push({
          id: `pago_${String(row.id)}`,
          type: 'payment',
          title: 'Mensalidade paga',
          body: `${String(row.descricao || 'Mensalidade')} · ${formatBRL(row.valor)}`,
          created_at: String(row.created_at || ''),
        });
      });
  }

  if (rezas.status === 'fulfilled') {
    (rezas.value as any[])
      .filter((pedido) => String(pedido.status || '') === 'pendente')
      .slice(0, 5)
      .forEach((pedido) => {
        items.push({
          id: `reza_${String(pedido.id)}`,
          type: 'reza',
          title: 'Novo pedido de reza',
          body: `${String(pedido.nome || 'Consulente')} · ${String(pedido.mensagem || '').slice(0, 120)}`,
          created_at: String(pedido.created_at || ''),
        });
      });
  }

  if (giras.status === 'fulfilled') {
    (giras.value as any[])
      .filter((event) => String(event.tipo || '').toLowerCase() !== 'obrigação')
      .slice(0, 4)
      .forEach((event) => {
        const eventId = String(event.id || '').trim();
        if (!eventId) return;
        const hora = event.hora ? ` às ${String(event.hora).slice(0, 5)}` : '';
        items.push({
          // ID estável só pelo evento — não incluir data (formato varia e “deslê” o sino).
          id: `gira_${eventId}`,
          type: 'event',
          title: `Lembrete de gira: ${String(event.titulo || 'gira marcada')}`,
          body: `Marcada para ${formatDay(String(event.data))}${hora}.`,
          created_at: eventTimestamp(event),
        });
      });
  }

  if (obrigacoes.status === 'fulfilled') {
    (obrigacoes.value.data || []).forEach((row) => {
      const rowId = String(row.id || '').trim();
      if (!rowId) return;
      items.push({
        id: `obg_${rowId}`,
        type: 'obligation',
        title: `Lembrete de obrigação: ${String(row.titulo || 'obrigação agendada')}`,
        body: `Agendada para ${formatDay(String(row.data))}.`,
        created_at: eventTimestamp(row),
      });
    });
  }

  if (pedidosLoja.status === 'fulfilled') {
    (pedidosLoja.value as any[]).forEach((pedido) => {
      items.push({
        id: `loja_${String(pedido.id)}`,
        type: 'store',
        title: pedido.tipo === 'reserva' ? 'Nova reserva na loja' : 'Novo pedido na loja',
        body: `${String(pedido.filho_nome || 'Membro da casa')} · ${formatBRL(pedido.valor_total)}`,
        created_at: String(pedido.created_at || ''),
      });
    });
  }

  if (falhasEnvio.status === 'fulfilled') {
    (falhasEnvio.value.data || []).forEach((log) => {
      items.push({
        id: `wafail_${String(log.id)}`,
        type: 'wafail',
        title: 'Falha no envio de WhatsApp',
        body: `A mensagem${log.tipo ? ` (${String(log.tipo)})` : ''} para ${String(log.telefone || 'o destinatário')} não foi entregue.`,
        created_at: String(log.created_at || ''),
      });
    });
  }

  // Stable release date: routine refreshes must never promote an old announcement.
  items.push({
    id: GIRA_REMINDER_FEATURE_NOTIF_ID,
    type: 'system',
    title: 'Nova função: lembrete automático de gira',
    body: 'Configure o intervalo no WhatsApp (1–7 dias) e o aviso no dia da gira.',
    created_at: '2026-08-13T11:55:12.000Z',
  });

  return { items, partial };
}

/** Fontes do sino do filho de santo: obrigação lançada no perfil, mensalidade,
 *  evento novo no calendário e PDF novo na biblioteca. */
async function loadFilhoNotifications(tenantId: string): Promise<LoadedNotifications> {
  const today = new Date();
  const start = notificationDay();
  const end = dateStrPlusDays(120);

  const [homeResult, participationResult, eventsResult, materialsResult] = await Promise.allSettled([
    authFetch(`/api/v1/filho/home?tenantId=${encodeURIComponent(tenantId)}`).then(async (response) => {
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Erro ao carregar pendências');
      return json;
    }),
    fetchMinhasParticipacoes(tenantId, start, end),
    authFetch(
      `/api/events?tenantId=${encodeURIComponent(tenantId)}&start=${start}&end=${end}&scope=calendar`,
    ).then(async (response) => {
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Erro ao carregar giras');
      return Array.isArray(json.data) ? json.data : [];
    }),
    authFetch(`/api/v1/library/materials?tenantId=${encodeURIComponent(tenantId)}`).then(
      async (response) => {
        const json = await response.json();
        if (!response.ok) throw new Error(json.error || 'Erro ao carregar biblioteca');
        return Array.isArray(json.data) ? json.data : [];
      },
    ),
  ]);

  let partial = sourcesPartial([homeResult, participationResult, eventsResult, materialsResult]);
  const items: RawNotification[] = [];

  const home = homeResult.status === 'fulfilled' ? homeResult.value : null;
  const financialStatus = String(home?.financialStatus || 'pago').toLowerCase();
  if (!['pago', 'paid', 'quitado', 'em dia'].includes(financialStatus)) {
    items.push({
      id: `filho_payment_${tenantId}_${today.getFullYear()}-${today.getMonth() + 1}`,
      type: 'payment',
      title: financialStatus === 'vencido' ? 'Mensalidade vencida' : 'Mensalidade em aberto',
      body: 'Confira os detalhes e a chave Pix disponibilizada pela casa.',
      created_at: '',
    });
  }

  const participations = participationResult.status === 'fulfilled' ? participationResult.value : [];
  const events = eventsResult.status === 'fulfilled' ? (eventsResult.value as any[]) : [];
  const upcoming = events
    .filter((item) => String(item.tipo || '').toLowerCase() !== 'obrigação')
    .sort((a, b) => String(a.data).localeCompare(String(b.data)));
  const nextEvent = upcoming[0];
  const nextParticipation = nextEvent
    ? participations.find((item) => item.event_id === String(nextEvent.id))
    : null;
  if (nextEvent && (!nextParticipation || nextParticipation.status === 'pendente')) {
    items.push({
      id: `event_${String(nextEvent.id)}`,
      type: 'event',
      title: `Nova gira no calendário: ${String(nextEvent.titulo || 'próxima gira')}`,
      body: `A casa aguarda sua confirmação para ${formatDay(String(nextEvent.data))}.`,
      created_at: eventTimestamp(nextEvent),
    });
  }

  if (materialsResult.status === 'fulfilled') {
    const recentLimit = new Date(isoDaysAgo(14)).getTime();
    (materialsResult.value as any[])
      .filter((material) => new Date(String(material.created_at || 0)).getTime() >= recentLimit)
      .slice(0, 3)
      .forEach((material) => {
        items.push({
          id: `pdf_${String(material.id)}`,
          type: 'library',
          title: 'Novo material na biblioteca',
          body: `${String(material.titulo || 'Material de estudo')}${material.categoria ? ` · ${String(material.categoria)}` : ''}`,
          created_at: String(material.created_at || ''),
        });
      });
  }

  const childId = String(home?.child?.id || '');
  if (childId) {
    const { data: obligations, error: obligationError } = await supabase
      .from('calendario_axe')
      .select('id, titulo, data, hora, created_at')
      .eq('tipo', 'Obrigação')
      .eq('tenant_id', tenantId)
      .like('descricao', `%FILHO_ID:${childId}%`)
      .order('data', { ascending: false })
      .limit(10);
    partial ||= Boolean(obligationError);
    const seen = loadObrigacoesSeen(childId);
    (obligations || [])
      .filter((item) => !seen.has(String(item.id)))
      .slice(0, 3)
      .forEach((item) => {
        items.push({
          id: `obligation_${String(item.id)}`,
          type: 'obligation',
          title: String(item.titulo || 'Nova obrigação registrada'),
          body: `Orientação registrada para ${formatDay(String(item.data))}.`,
          created_at: eventTimestamp(item),
        });
      });
  }

  return { items, partial };
}

export default function NotificationPanel({
  tenantData,
  userRole,
  userId,
  onNavigate,
  placement = 'fixed',
  variant = 'default',
}: NotificationPanelProps) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [featureModalOpen, setFeatureModalOpen] = useState(false);
  const [whatsappModalOpen, setWhatsappModalOpen] = useState(false);
  const [whatsappResolved, setWhatsappResolved] = useState(false);
  const [rawItems, setRawItems] = useState<RawNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedError, setFeedError] = useState(false);
  const [feedScope, setFeedScope] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLElement | null>(null);
  const isFilho = userRole === 'filho';
  const tenantId = tenantData?.tenant_id ? String(tenantData.tenant_id) : null;
  const scope = `${userId || ''}:${tenantId || ''}`;
  const { store: inbox, snapshot: inboxState } = useNotificationInbox(userId, tenantId);
  const reloadRef = useRef<() => void>(() => {});
  useSupportRealtime(supabase, !isFilho && tenantId ? userId : null, () => reloadRef.current());

  useEffect(() => {
    setRawItems([]);
    setFeedScope('');
    setOpen(false);
    setWhatsappResolved(false);
    setWhatsappModalOpen(false);
  }, [userId, tenantId]);

  useEffect(() => {
    const closeOnOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  useEffect(() => {
    if (!tenantId || !userId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    let inFlight = false;
    let queued = false;
    const load = async (queueIfBusy = false) => {
      if (cancelled) return;
      if (inFlight) {
        queued ||= queueIfBusy;
        return;
      }
      inFlight = true;
      setLoading(true);
      try {
        const [base, receipts, house, support, birthdays] = await Promise.allSettled([
          isFilho ? loadFilhoNotifications(tenantId) : loadZeladorNotifications(tenantId, userId ?? null),
          receiptRequest(`/api/v1/financial/comprovantes/eventos?tenantId=${encodeURIComponent(tenantId)}`),
          isFilho ? Promise.resolve([]) : loadHouseNotifications(tenantId),
          isFilho ? Promise.resolve([]) : loadSupportNotifications(),
          authFetch(`/api/v1/birthdays/inbox?tenantId=${encodeURIComponent(tenantId)}`).then(async response=>{const data=await response.json();if(!response.ok)throw Error(data.error||'Avisos indisponíveis');return data;}),
        ]);
        const result=base.status==='fulfilled'?base.value:{items:[],partial:true};
        const items = [...result.items];
        if (receipts.status === 'fulfilled') items.push(...(receipts.value.data || []));
        if (house.status === 'fulfilled') items.push(...house.value);
        if (support.status === 'fulfilled') items.push(...support.value);
        if(birthdays.status==='fulfilled')items.push(...(birthdays.value.data||[]).map((row:any)=>({id:'birthday:'+row.id,type:'birthday' as const,title:row.title,body:row.body,created_at:row.created_at})));
        result.partial ||= [birthdays, receipts, house, support].some(source => source.status === 'rejected');
        if (!isFilho) {
          const trialFollowup = buildTrialFollowup(tenantData);
          if (trialFollowup) items.unshift(trialFollowup);
          if (tenantData?.whatsapp_missing && !whatsappResolved) {
            items.unshift({
              id: COMPLETE_WHATSAPP_NOTIF_ID,
              type: 'system',
              title: 'Complete seu WhatsApp',
              body: 'Precisamos do seu número para acompanhar a configuração da sua casa.',
              created_at: '',
            });
          }
        }
        if (!cancelled) {
          setRawItems(previous => result.partial
            ? [...new Map([...previous, ...items].map(item => [item.id, item])).values()] : items);
          setFeedScope(scope);
          setFeedError(result.partial);
          inbox.setItems(items.map(item => item.id));
          void inbox.sync();
        }
      } catch (error) {
        if (!cancelled) setFeedError(true);
        console.warn('[notifications] load:', error);
      } finally {
        inFlight = false;
        if (!cancelled) {
          setLoading(false);
          if (queued) {
            queued = false;
            void load();
          }
        }
      }
    };
    reloadRef.current = () => { void load(true); void inbox.sync(); };
    void load();
    const interval = window.setInterval(() => { if (!document.hidden) void load(); }, 30_000);
    const refreshOnFocus = () => void load();
    window.addEventListener('focus', refreshOnFocus);
    const refreshReceipt=()=>void load();window.addEventListener(RECEIPT_UPDATED,refreshReceipt);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshOnFocus);
      window.removeEventListener(RECEIPT_UPDATED,refreshReceipt);
    };
  }, [isFilho, tenantId, tenantData?.expires_at, tenantData?.is_trial, tenantData?.whatsapp_missing, userId, whatsappResolved, inbox, scope]);

  const allNotifications = useMemo<AppNotification[]>(() => {
    if (feedScope !== scope || !inboxState.ready) return [];
    const unique = new Map<string, AppNotification>();
    for (const item of rawItems) {
      const id = canonicalNotificationId(item.id);
      const state = inboxState.records[id];
      if (!state || state.dismissed_at) continue;
      const date = notificationDisplayDate(item.created_at, state.first_seen_at);
      unique.set(id, { ...item, id, created_at: date, read: Boolean(state.read_at),
        dateLabel: date === notificationInstant(item.created_at) ? 'Registrada em' : 'Vista pela primeira vez em' });
    }
    return sortNotificationDates([...unique.values()]).slice(0, LIST_CAP);
  }, [rawItems, inboxState.records, inboxState.ready, scope, feedScope]);
  const unread = allNotifications.filter(notification => !notification.read).length;
  const visibleNotifications = filter === 'unread'
    ? allNotifications.filter(notification => !notification.read) : allNotifications;
  const markAllRead = () => inbox.markRead(allNotifications.map(item => item.id));
  const markRead = (id: string) => inbox.markRead([id]);
  const dismiss = (id: string) => inbox.dismiss(id);

  useEffect(() => {
    if (open) reloadRef.current();
  }, [open]);

  const openNotification = (notification: AppNotification) => {
    if (notification.id === COMPLETE_WHATSAPP_NOTIF_ID) {
      setOpen(false);
      setWhatsappModalOpen(true);
      return;
    }
    markRead(notification.id);
    setOpen(false);
    if (notification.id.startsWith('trial_followup_')) {
      onNavigate?.(notification.id === 'trial_followup_decision' ? 'subscription' : 'dashboard');
      return;
    }
    if (notification.id === GIRA_REMINDER_FEATURE_NOTIF_ID) {
      setFeatureModalOpen(true);
      return;
    }
    if (notification.ticketId) {
      openSupportTicket(notification.ticketId, onNavigate);
      return;
    }
    if (notification.target === 'financial-mensalidades' && !isFilho) {
      openReceiptInbox(onNavigate);
      return;
    }
    onNavigate?.(notification.target || notificationTarget(notification.type, isFilho));
  };

  const popover = open ? (
    <motion.section
      ref={popoverRef}
      role="dialog"
      aria-label="Central de notificações"
      initial={{ opacity: 0, y: -10, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -8, scale: 0.97 }}
      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
      className="axecloud-notification-popover"
    >
      <div className="axecloud-notification-header">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="axecloud-notification-heading-icon">
              <Sparkles className="h-4 w-4" aria-hidden />
            </span>
            <h2 className="font-display text-base font-extrabold text-white">
              {isFilho ? 'Avisos da casa' : 'Notificações'}
            </h2>
          </div>
          <p className="mt-1 text-[11px] text-[#8B96A8]">
            {unread
              ? `${unread} ${unread === 1 ? 'novidade precisa' : 'novidades precisam'} da sua atenção`
              : 'Nenhuma notificação não lida'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="axecloud-notification-close"
          aria-label="Fechar notificações"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div className="axecloud-notification-toolbar">
        <div className="axecloud-notification-filter" role="tablist" aria-label="Filtrar notificações">
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'all'}
            onClick={() => setFilter('all')}
            className={cn(filter === 'all' && 'is-active')}
          >
            Todas
            <span>{allNotifications.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'unread'}
            onClick={() => setFilter('unread')}
            className={cn(filter === 'unread' && 'is-active')}
          >
            Não lidas
            <span>{unread}</span>
          </button>
        </div>
        {unread > 0 ? (
          <button
            type="button"
            onClick={markAllRead}
            className="axecloud-notification-read-all"
          >
            <CheckCheck className="h-3.5 w-3.5" aria-hidden />
            Ler todas
          </button>
        ) : null}
      </div>

      {(feedError || inboxState.error) ? (
        <div className="axecloud-notification-status" role="status">
          <span>{inboxState.error ? 'Sem sincronização. Suas alterações serão reenviadas.' : 'Alguns avisos não puderam ser atualizados.'}</span>
          <button type="button" onClick={() => reloadRef.current()}>Tentar novamente</button>
        </div>
      ) : null}
      <div className="axecloud-notification-list" aria-busy={loading}>
        {loading && !visibleNotifications.length ? <p className="axecloud-notification-status" role="status">Carregando notificações…</p> : null}
        <AnimatePresence initial={false} mode="popLayout">
          {visibleNotifications.length ? (
            visibleNotifications.map((notification) => {
              const meta = TYPE_META[notification.type];
              return (
                <motion.article
                  layout
                  key={notification.id}
                  initial={{ opacity: 0, x: 12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -12, height: 0 }}
                  className={cn(
                    'axecloud-notification-item',
                    !notification.read && 'is-unread',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => openNotification(notification)}
                    className="flex min-w-0 flex-1 items-start gap-3 text-left"
                  >
                    <span
                      className={cn(
                        'mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border',
                        meta.surfaceClass,
                        meta.iconClass,
                      )}
                    >
                      {meta.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="text-[9px] font-black uppercase tracking-[0.12em] text-[#748094]">
                          {meta.label}
                        </span>
                        {!notification.read ? (
                          <span className="h-1.5 w-1.5 rounded-full bg-primary shadow-[0_0_8px_rgba(255,199,0,.8)]" />
                        ) : null}
                      </span>
                      <span
                        className={cn(
                          'axecloud-notification-title mt-1 block text-[13px] font-bold leading-snug',
                          notification.read ? 'text-[#B5BECC]' : 'text-white',
                        )}
                      >
                        {notification.title}
                      </span>
                      <span className="axecloud-notification-body mt-1 line-clamp-2 block text-[11px] leading-relaxed text-[#7E899A]">
                        {notification.body}
                      </span>
                      <span className="axecloud-notification-date">
                        <span>{notification.dateLabel}</span>
                        <time dateTime={notification.created_at}>{formatNotificationDate(notification.created_at)} · Brasília</time>
                      </span>
                    </span>
                  </button>
                  <div className="axecloud-notification-actions">
                  {!notification.read ? (
                    <button type="button" className="axecloud-notification-dismiss" onClick={() => markRead(notification.id)} aria-label={`Marcar como lida: ${notification.title}`} title="Marcar como lida">
                      <Check className="h-4 w-4" aria-hidden />
                    </button>
                  ) : null}
                  {notification.id !== COMPLETE_WHATSAPP_NOTIF_ID ? (
                    <button
                      type="button"
                      onClick={() => dismiss(notification.id)}
                      className="axecloud-notification-dismiss"
                      aria-label={`Remover ${notification.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  ) : null}
                  </div>
                </motion.article>
              );
            })
          ) : !loading && !feedError ? (
            <motion.div
              key="empty"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="axecloud-notification-empty"
            >
              <span className="axecloud-notification-empty-icon">
                <Check className="h-5 w-5" aria-hidden />
              </span>
              <p className="font-display text-sm font-bold text-white">
                {filter === 'unread' ? 'Tudo foi lido' : 'Tudo em ordem'}
              </p>
              <p className="mt-1 max-w-[220px] text-center text-[11px] leading-relaxed text-[#738095]">
                {isFilho
                  ? 'Os novos avisos da sua caminhada aparecerão aqui.'
                  : 'As novidades importantes da gestão aparecerão aqui.'}
              </p>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      <div className="axecloud-notification-footer">
        <span>{loading || inboxState.syncing ? 'Atualizando…' : inboxState.error ? 'Alterações salvas neste aparelho' : inboxState.lastSynced ? 'Sincronizado com sua conta' : 'Aguardando sincronização'}</span>
        <button type="button" aria-label="Atualizar notificações" onClick={() => reloadRef.current()} disabled={loading || inboxState.syncing}>
          <RefreshCw className={cn('h-4 w-4', (loading || inboxState.syncing) && 'animate-spin')} aria-hidden />
        </button>
      </div>
    </motion.section>
  ) : null;

  return (
    <div
      ref={rootRef}
      className={cn(
        'axecloud-notification-root',
        placement === 'inline' ? 'is-inline' : 'is-fixed',
        variant === 'dashboard' && 'is-dashboard',
      )}
    >
      <motion.button
        type="button"
        whileTap={{ scale: 0.9 }}
        aria-label={
          unread ? `Abrir notificações, ${unread} não ${unread === 1 ? 'lida' : 'lidas'}` : 'Abrir notificações'
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((current) => !current)}
        className={cn('axecloud-notification-trigger', open && 'is-open')}
        data-filho-tour="header-notificacoes"
      >
        <Bell className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden />
        {unread > 0 ? (
          <motion.span
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            className="axecloud-notification-badge"
            aria-hidden
          >
            {unread > 9 ? '9+' : unread}
          </motion.span>
        ) : null}
      </motion.button>

      {placement === 'inline' && typeof document !== 'undefined'
        ? createPortal(<AnimatePresence>{popover}</AnimatePresence>, document.body)
        : (
          <AnimatePresence>{popover}</AnimatePresence>
        )}

      <GiraReminderFeatureModal
        open={featureModalOpen}
        onClose={() => setFeatureModalOpen(false)}
        onConfigure={() => {
          setFeatureModalOpen(false);
          requestOpenGiraReminderConfig();
          onNavigate?.('calendar');
        }}
      />
      <CompleteWhatsAppModal
        open={whatsappModalOpen}
        leaderName={tenantData?.cargo}
        terreiroName={tenantData?.nome}
        onClose={() => setWhatsappModalOpen(false)}
        onSaved={() => {
          markRead(COMPLETE_WHATSAPP_NOTIF_ID);
          setWhatsappResolved(true);
          setWhatsappModalOpen(false);
        }}
      />
    </div>
  );
}
