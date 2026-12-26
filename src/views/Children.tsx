import MemberSelfRegistrationInvite from '../components/MemberSelfRegistrationInvite';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Info, Plus, Mail, Search, Trash2, Phone, Loader2, Lock, X, MessageCircle, MoreVertical, Send, UserCheck, Clock3, Users, Cake, AlertCircle, CalendarDays, ArrowUpRight, Pencil, ListFilter } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '../lib/utils';
import useSWR from 'swr';
import { childrenReadKey, loadChildren, loadPendingPayments, recentChildren, forgetChildren, type ChildrenScope } from '../lib/childrenRead';
import { authFetch } from '../lib/authenticatedFetch';
import { whatsappApiUrl, whatsappRailwayHeaders } from '../lib/whatsappApiUrl';
import { supabase } from '../lib/supabase';
import { MODAL_TW } from '../lib/modalMotion';
import { AppPageShell, AppPanelLoading } from '../components/app/AppTopNav';
import {
  AppDemoPanelHeader,
  AppDemoTableShell,
  appInputClass,
  childStatusClass,
} from '../components/ui/appDemoUi';
import Avatar from '../components/Avatar';
import { PLAN_LIMITS, PLAN_NAMES, canonicalPlanSlug } from '../constants/plans';
import ChildrenCurrentExperience from '../components/children/ChildrenCurrentExperience';
import BodyPortal from '../components/BodyPortal';
import { confirmAction } from '../lib/confirmAction';
import { reportFeatureFailureClient } from '../lib/telemetryClient';
import { formatMemberPhone as formatTelefoneBr } from '../../lib/memberPhone';
import MemberPasswordForm from '../components/MemberPasswordForm';

export interface Child {
  id: string;
  nome: string;
  foto_url: string;
  orixa_frente: string;
  cargo: string;
  data_nascimento: string;
  data_entrada: string;
  status: 'Ativo' | 'Pendente' | 'Inativo';
  quizilas: string[];
  whatsapp_phone?: string | null;
  telefone?: string | null;
  cpf?: string | null;
  email?: string | null;
  /** Preenchido no primeiro login do membro — sem isso, ainda não entrou no app. */
  user_id?: string | null;
  created_at?: string | null;
}

/** Membro já autenticou ao menos uma vez (tem conta vinculada). */
export function childHasAppAccess(child: { user_id?: string | null }): boolean {
  return Boolean(String(child?.user_id || '').trim());
}

interface ChildrenProps {
  setActiveTab: (tab: string) => void;
  user: any;
  tenantData?: any;
  setSelectedChildId: (id: string | null) => void;
}

export const CARGO_PRESETS = [
  'Abiã',
  'Iyawó',
  'Ekeji',
  'Ogã',
  'Babalaô',
  'Cambono',
  'Curimbeiro',
  'Mãe Pequena',
  'Pai Pequeno',
  'Médium de Desenvolvimento',
  'Filho de Santo',
];

export default function Children({ setActiveTab, user, tenantData, setSelectedChildId }: ChildrenProps) {
  const tenantId = tenantData?.tenant_id;
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('Todos');

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [resendingWelcome, setResendingWelcome] = useState(false);
  const [openActionsId, setOpenActionsId] = useState<string | null>(null);
  const [sendingCredentialsId, setSendingCredentialsId] = useState<string | null>(null);

  const [sortBy, setSortBy] = useState<'nome' | 'entrada' | 'aniversario'>('nome');
  const [previewChildId, setPreviewChildId] = useState<string | null>(null);


  const openAddModal = useCallback(() => {
    setAddModalOpen(true);
  }, []);

  const scope = useMemo<ChildrenScope | undefined>(() => user?.id && tenantId
    ? { userId: user.id, tenantId } : undefined, [user?.id, tenantId]);
  const cachedRows = useMemo(() => scope ? recentChildren(scope) : undefined, [scope]);
  const read = useCallback((url: string, init?: RequestInit) => authFetch(url, {
    ...init, signal: AbortSignal.timeout(15000),
  }), []);
  const members = useSWR<Child[]>(childrenReadKey(scope), () => loadChildren(scope!, read), {
    fallbackData: cachedRows, keepPreviousData: false, revalidateOnMount: true,
    revalidateOnFocus: true, dedupingInterval: 2000, errorRetryCount: 1,
    shouldRetryOnError: (error) => ![401, 403].includes(error?.status),
  });
  const accessDenied = [401, 403].includes(members.error?.status);
  const children = accessDenied ? [] : members.data ?? [];
  const loading = !members.data && !members.error;
  const payments = useSWR<any[]>(scope && members.data && !accessDenied
    ? ['children-pending-payments-v2', scope.userId, scope.tenantId] : null,
    () => loadPendingPayments(scope!, read), {
      keepPreviousData: false, revalidateOnFocus: true, dedupingInterval: 2000, errorRetryCount: 1,
      shouldRetryOnError: (error) => ![401, 403].includes(error?.status),
    });
  const pendingPayments = payments.data ?? [];
  const pendingPaymentsLoading = !payments.data && !payments.error;
  const financialState = payments.error ? 'error' : pendingPaymentsLoading ? 'loading' : 'ready';
  const mutateMembers = members.mutate, mutatePayments = payments.mutate;
  const fetchChildren = useCallback(() => {
    if (scope) forgetChildren(scope);
    return Promise.allSettled([mutateMembers(), mutatePayments()]);
  }, [scope, mutateMembers, mutatePayments]);
  const startedAt = useMemo(() => performance.now(), [scope]);
  const perfReported = useRef<ChildrenScope | undefined>(undefined);
  useEffect(() => {
    if (!scope || !members.data || accessDenied || perfReported.current === scope) return;
    const frame = requestAnimationFrame(() => {
      perfReported.current = scope;
      if (new URLSearchParams(window.location.search).get('childrenPerf') === '1') {
        console.info('[children:ready]', JSON.stringify({ mountMs: Math.round(performance.now() - startedAt),
          source: cachedRows ? 'recent-dashboard' : 'network' }));
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [scope, members.data, accessDenied, startedAt, cachedRows]);

  useEffect(() => {
    if (!openActionsId) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest('[data-child-actions-root]')) return;
      setOpenActionsId(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenActionsId(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openActionsId]);

  async function handleResendDadosAcessoWhatsApp() {
    if (!user?.id) return;
    const ok = await confirmAction({
      title: 'Enviar acesso para toda a corrente?',
      description: 'Cada pessoa com WhatsApp e acesso configurado receberá o Registro da casa e as instruções de entrada. Os envios entram na fila anti-spam e podem levar alguns minutos.',
      confirmLabel: 'Enviar acessos',
      tone: 'primary',
    });
    if (!ok) return;

    setResendingWelcome(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Sessão expirada. Faça login novamente.');

      const response = await fetch(whatsappApiUrl('/whatsapp/resend-dados-acesso'), {
        method: 'POST',
        headers: whatsappRailwayHeaders(token, user.id),
        body: JSON.stringify({}),
      });
      const result = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(result.error || 'Não foi possível enfileirar o envio.');
      }

      const parts = [
        `${result.sent ?? 0} enviada(s)`,
        result.failed ? `${result.failed} falha(s)` : null,
        result.skippedNoPhone ? `${result.skippedNoPhone} sem WhatsApp` : null,
        result.skippedNoCpf ? `${result.skippedNoCpf} sem senha de acesso configurada` : null,
      ].filter(Boolean);

      const { showHouseToast } = await import('../lib/houseToast');
      showHouseToast(`Acessos enfileirados · ${parts.join(' · ')}`);
    } catch (error) {
      console.error('[Children] resend dados acesso WA:', error);
      const { showHouseToast } = await import('../lib/houseToast');
      showHouseToast(error instanceof Error ? error.message : 'Erro ao enviar acesso via WhatsApp.', 'error');
    } finally {
      setResendingWelcome(false);
    }
  }

  async function handleSendCredentials(childId: string, childName: string) {
    if (!user?.id) return;
    if (sendingCredentialsId) return;
    const ok = await confirmAction({
      title: `Enviar acesso para ${childName}?`,
      description: 'A pessoa receberá o Registro da casa e as instruções de entrada no WhatsApp. Reenvios muito próximos são bloqueados para evitar spam.',
      confirmLabel: 'Enviar acesso',
      tone: 'primary',
    });
    if (!ok) return;

    setOpenActionsId(null);
    setSendingCredentialsId(childId);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Sessão expirada. Faça login novamente.');

      const response = await fetch(whatsappApiUrl('/whatsapp/send'), {
        method: 'POST',
        headers: whatsappRailwayHeaders(token, user.id),
        body: JSON.stringify({
          tipo: 'dados_acesso',
          filhoId: childId,
          variables: {
            nome_filho: childName,
            nome_terreiro: tenantData?.nome || 'AxéCloud',
            nome_sistema: 'AxéCloud',
            email_filho: children.find((c) => c.id === childId)?.email || '',
          },
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || 'Não foi possível enviar o acesso.');
      }
      const { showHouseToast } = await import('../lib/houseToast');
      showHouseToast(`Acesso enviado · ${childName} entra com WhatsApp, E-mail ou Registro e a senha de acesso`);
    } catch (error) {
      console.error('[Children] send credentials WA:', error);
      const { showHouseToast } = await import('../lib/houseToast');
      showHouseToast(error instanceof Error ? error.message : 'Erro ao enviar acesso via WhatsApp.', 'error');
    } finally {
      setSendingCredentialsId(null);
    }
  }

  async function handleDelete(id: string, name: string) {
    setOpenActionsId(null);
    if (!(await confirmAction({ title: `Excluir o perfil de ${name}?`, description: 'O cadastro e o acesso desta pessoa serão removidos. Esta ação não pode ser desfeita.', confirmLabel: 'Excluir perfil', tone: 'danger' }))) return;

    const snapshot = children;
    if (scope) forgetChildren(scope);
    void mutateMembers((prev) => prev?.filter((c) => c.id !== id), false);
    setDeletingId(id);

    try {
      const qs = new URLSearchParams({
        userId: user.id,
        ...(tenantId ? { tenantId } : {}),
      });
      const response = await authFetch(`/api/children/${encodeURIComponent(id)}?${qs}`, {
        method: 'DELETE',
        cache: 'no-store',
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || 'Erro ao excluir filho de santo');
      }
      const { showHouseToast } = await import('../lib/houseToast');
      showHouseToast(`${name} foi removido da corrente`);
    } catch (error) {
      console.error('Error deleting child:', error);
      void mutateMembers(snapshot, false);
      const { showHouseToast } = await import('../lib/houseToast');
      showHouseToast(error instanceof Error ? error.message : 'Erro ao excluir filho de santo.', 'error');
    } finally {
      setDeletingId(null);
    }
  }

  const filteredChildren = useMemo(() => {
    const normalizedSearch = searchTerm.trim().toLowerCase();
    return children.filter(child => {
      const matchesSearch = [child.nome, child.cargo, child.whatsapp_phone, child.telefone]
        .some((value) => String(value || '').toLowerCase().includes(normalizedSearch));
      const matchesStatus =
        filterStatus === 'Todos'
          ? true
          : filterStatus === 'Sem acesso'
            ? !childHasAppAccess(child)
            : child.status === filterStatus;
      return matchesSearch && matchesStatus;
    }).sort((a, b) => {
      if (sortBy === 'entrada') {
        return String(b.data_entrada || '').localeCompare(String(a.data_entrada || ''));
      }
      if (sortBy === 'aniversario') {
        return String(a.data_nascimento || '').slice(5).localeCompare(String(b.data_nascimento || '').slice(5));
      }
      return a.nome.localeCompare(b.nome, 'pt-BR');
    });
  }, [children, searchTerm, filterStatus, sortBy]);

  const incompleteChildren = useMemo(
    () => children.filter((child) => !String(child.whatsapp_phone || child.telefone || '').trim() || !String(child.data_nascimento || '').trim()).length,
    [children],
  );
  const withoutAccessCount = useMemo(
    () => children.filter((child) => !childHasAppAccess(child)).length,
    [children],
  );
  const birthdaysThisMonth = useMemo(() => {
    const month = new Date().getMonth() + 1;
    return children.filter((child) => Number(String(child.data_nascimento || '').slice(5, 7)) === month).length;
  }, [children]);
  const pendingChildIds = useMemo(
    () => new Set(pendingPayments.map((payment) => String(payment?.filho_id || payment?.child_id || '')).filter(Boolean)),
    [pendingPayments],
  );
  const previewChild = children.find((child) => child.id === previewChildId) || null;
  
  const currentPlan = canonicalPlanSlug(tenantData?.plan);
  const childLimit = PLAN_LIMITS[currentPlan] || PLAN_LIMITS.premium;
  const isLimitReached = children.length >= childLimit;

  if (!scope || (loading && children.length === 0)) {
    return <AppPanelLoading />;
  }

  if (accessDenied || (members.error && !members.data)) {
    return <AppPageShell><div role="alert" className="rounded-xl border bg-white p-5">
      <p>Não foi possível carregar os filhos de santo. Tente novamente.</p>
      <button type="button" onClick={() => void fetchChildren()}>Tentar novamente</button>
    </div></AppPageShell>;
  }

  const searchBar = (
    <div className="flex flex-col items-end gap-2">
      <button
        type="button"
        onClick={openAddModal}
        disabled={isLimitReached}
        className={cn(
          'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-4 py-2 text-sm font-black transition-all',
          isLimitReached
            ? 'cursor-not-allowed border-[#1E242B] bg-[#12161A] text-zinc-600'
            : 'border-primary bg-primary text-[#17130D] shadow-sm hover:bg-[#FFD34E]',
        )}
      >
        {isLimitReached ? (
          <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden />
        ) : (
          <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden />
        )}
        Convidar membro
      </button>
      {isLimitReached ? (
        <p className="text-[10px] leading-snug text-[#94A3B8]">
          Limite de {childLimit} filhos no plano {PLAN_NAMES[currentPlan] || currentPlan}.
        </p>
      ) : null}
    </div>
  );

  return (
    <AppPageShell>
      <div className="children-v5-page">
      {members.error && <p role="status">Não foi possível atualizar a lista. Exibindo os últimos dados carregados.</p>}
      {payments.error && <p role="status">Situação financeira indisponível. <button type="button" onClick={() => void mutatePayments()}>Tentar novamente</button></p>}
      <ChildrenCurrentExperience
        childrenData={children}
        filteredChildren={filteredChildren}
        pendingChildIds={pendingChildIds}
        financialState={financialState}
        incompleteChildren={incompleteChildren}
        withoutAccessCount={withoutAccessCount}
        birthdaysThisMonth={birthdaysThisMonth}
        searchTerm={searchTerm}
        filterStatus={filterStatus}
        sortBy={sortBy}
        isLimitReached={isLimitReached}
        childLimit={childLimit}
        planName={PLAN_NAMES[currentPlan] || currentPlan}
        resendingWelcome={resendingWelcome}
        openActionsId={openActionsId}
        deletingId={deletingId}
        sendingCredentialsId={sendingCredentialsId}
        onSearchChange={setSearchTerm}
        onStatusChange={setFilterStatus}
        onSortChange={setSortBy}
        onAdd={openAddModal}
        onResendAll={() => void handleResendDadosAcessoWhatsApp()}
        onPreview={setPreviewChildId}
        onActionsChange={setOpenActionsId}
        onSendCredentials={(id, name) => void handleSendCredentials(id, name)}
        onDelete={(id, name) => void handleDelete(id, name)}
      />

      {false && <div className="hidden" aria-hidden="true">
      <AppDemoPanelHeader
        title="Filhos de Santo"
        description={`${children.length} ${children.length === 1 ? 'pessoa cadastrada' : 'pessoas cadastradas'} na corrente da casa.`}
        action={searchBar}
      />

      <div className="app-metric-rail mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[
          {
            label: 'Filhos ativos',
            value: children.filter((child) => child.status === 'Ativo').length,
            icon: UserCheck,
            color: 'text-emerald-300',
            bg: 'border-emerald-400/20 bg-emerald-400/10',
          },
          {
            label: 'Cadastros incompletos',
            value: incompleteChildren,
            icon: AlertCircle,
            color: 'text-amber-300',
            bg: 'border-amber-400/20 bg-amber-400/10',
          },
          {
            label: 'Mensalidades pendentes',
            value: pendingPaymentsLoading ? '…' : pendingPayments.length,
            icon: Clock3,
            color: 'text-rose-300',
            bg: 'border-rose-400/20 bg-rose-400/10',
          },
          {
            label: 'Aniversários no mês',
            value: birthdaysThisMonth,
            icon: Cake,
            color: 'text-violet-300',
            bg: 'border-violet-400/20 bg-violet-400/10',
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.label}
              className="flex min-w-0 items-center gap-3 rounded-lg border border-[#252C35] bg-[#151A21] p-4 shadow-[0_18px_44px_-34px_rgba(0,0,0,0.9)]"
            >
              <span className={cn('hidden h-10 w-10 shrink-0 place-items-center rounded-xl border sm:grid', item.bg)}>
                <Icon className={cn('h-5 w-5', item.color)} aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="truncate text-xs font-black uppercase tracking-[0.1em] text-[#8E9AAA]">
                  {item.label}
                </p>
                <p className="font-display text-xl font-black text-[#F8FAFC] sm:text-2xl">{item.value}</p>
              </div>
            </div>
          );
        })}
      </div>

      <section className="app-command-strip mb-4 rounded-lg border border-[#252C35] bg-[#11151A] p-3 sm:p-4" aria-label="Busca e filtros">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="absolute left-3.5 top-3.5 h-4 w-4 text-[#7F8B9C]" aria-hidden />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por nome, telefone ou cargo"
              className={cn(appInputClass, 'min-h-11 pl-10 text-sm')}
            />
          </div>
          <label className="flex items-center gap-2 text-xs font-bold text-[#8E9AAA]">
            Ordenar por
            <select
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as typeof sortBy)}
              className={cn(appInputClass, 'min-h-11 w-auto py-2 text-sm')}
            >
              <option value="nome">Nome</option>
              <option value="entrada">Entrada na casa</option>
              <option value="aniversario">Aniversário</option>
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
        {['Todos', 'Ativo', 'Pendente', 'Inativo', 'Sem acesso'].map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setFilterStatus(status)}
            className={cn(
              'rounded-lg border px-3 py-2 text-xs font-bold transition-all',
              filterStatus === status
                ? 'border-primary/35 bg-primary/10 text-primary'
                : 'border-[#1E242B] bg-[#12161A] text-[#94A3B8] hover:text-[#F1F5F9]',
            )}
          >
            {status}
          </button>
        ))}
        <button
          type="button"
          onClick={() => void handleResendDadosAcessoWhatsApp()}
          disabled={resendingWelcome || children.length === 0}
          className={cn(
            'ml-auto inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-all',
            resendingWelcome || children.length === 0
              ? 'cursor-not-allowed border-[#1E242B] bg-[#12161A] text-zinc-600'
              : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-400 hover:border-emerald-500/50 hover:bg-emerald-500/15',
          )}
        >
          {resendingWelcome ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <MessageCircle className="h-3.5 w-3.5" aria-hidden />
          )}
          {resendingWelcome ? 'Enviando acessos…' : 'Enviar acesso'}
        </button>
        </div>
        <p className="mt-2 text-[11px] font-semibold leading-snug text-[#8E9AAA]">
          Cada pessoa entra com o Registro da casa e a senha definida pela zeladoria.
        </p>
      </section>

      <div className="space-y-3">
        <div className="grid gap-3 md:hidden">
          {filteredChildren.map((child) => {
            const phone = child.whatsapp_phone || child.telefone;
            const hasPendingPayment = pendingChildIds.has(child.id);
            return (
              <button
                key={child.id}
                type="button"
                onClick={() => setPreviewChildId(child.id)}
                className="rounded-lg border border-[#252C35] bg-[#151A21] p-4 text-left text-[#F8FAFC] transition hover:border-primary/30"
              >
                <div className="flex items-start gap-3">
                  <Avatar src={child.foto_url} name={child.nome} shape="circle" textSize="text-sm" className="h-12 w-12 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-black">{child.nome}</p>
                    <p className="mt-0.5 truncate text-xs font-semibold text-[#8E9AAA]">{child.cargo || 'Função não informada'} · {child.orixa_frente || 'Orixá não informado'}</p>
                  </div>
                  <ArrowUpRight className="h-4 w-4 text-[#64748B]" aria-hidden />
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <span className={childStatusClass(child.status)}>{child.status}</span>
                  {hasPendingPayment ? <span className="rounded-full border border-rose-400/20 bg-rose-400/10 px-2 py-1 text-xs font-bold text-rose-300">Mensalidade pendente</span> : null}
                  {phone ? <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#8E9AAA]"><Phone className="h-3 w-3" />{formatTelefoneBr(phone)}</span> : null}
                </div>
              </button>
            );
          })}
          {filteredChildren.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#BFB5A6] bg-white/55 px-5 py-10 text-center text-[#17130D]">
              <Users className="mx-auto h-8 w-8 text-[#9A6A00]" />
              <p className="mt-3 text-sm font-black">{children.length === 0 ? 'Sua corrente começa aqui' : 'Nenhum resultado encontrado'}</p>
              <p className="mt-1 text-xs font-semibold text-[#665F55]">{children.length === 0 ? 'Cadastre o primeiro filho de santo.' : 'Ajuste a busca ou os filtros.'}</p>
            </div>
          ) : null}
        </div>

        <div className="hidden md:block">
        <AppDemoTableShell>
            <table className="min-w-full divide-y divide-[#1E242B] text-xs">
              <thead className="bg-[#12161A]">
                <tr>
                  <th className="px-3 py-3 text-left text-[10px] font-bold uppercase tracking-wider text-[#94A3B8] md:px-4">
                    Filho
                  </th>
                  <th className="px-3 py-3 text-left text-[10px] font-bold uppercase tracking-wider text-[#94A3B8] md:px-4">
                    Cargo
                  </th>
                  <th className="hidden px-4 py-3 text-left text-[10px] font-bold uppercase tracking-wider text-[#94A3B8] md:table-cell">
                    Contato
                  </th>
                  <th className="hidden px-4 py-3 text-left text-[10px] font-bold uppercase tracking-wider text-[#94A3B8] md:table-cell">
                    Entrada na casa
                  </th>
                  <th className="px-3 py-3 text-left text-[10px] font-bold uppercase tracking-wider text-[#94A3B8] md:px-4">
                    Status
                  </th>
                  <th className="w-10 px-2 py-3 md:px-4" aria-label="Ações" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E242B]">
                {filteredChildren.map((child) => {
                  const isMenuOpen = openActionsId === child.id;
                  const isRowBusy = deletingId === child.id || sendingCredentialsId === child.id;

                  return (
                  <tr
                    key={child.id}
                    className="cursor-pointer transition-colors hover:bg-[#1E242B]/40"
                    onClick={() => {
                      setOpenActionsId(null);
                      setPreviewChildId(child.id);
                    }}
                  >
                    <td className="whitespace-nowrap px-3 py-3.5 font-medium text-[#F1F5F9] md:px-4">
                      <div className="flex items-center gap-2">
                        <Avatar
                          src={child.foto_url}
                          name={child.nome}
                          shape="circle"
                          textSize="text-[10px]"
                          className="h-7 w-7 shrink-0"
                        />
                        <span className="max-w-[9.5rem] truncate sm:max-w-none">{child.nome}</span>
                      </div>
                    </td>
                    <td className="px-3 py-3.5 text-[#94A3B8] md:px-4">{child.cargo || '—'}</td>
                    <td className="hidden px-4 py-3.5 text-[#AAB4C2] md:table-cell">
                      {child.whatsapp_phone || child.telefone ? formatTelefoneBr(child.whatsapp_phone || child.telefone || '') : 'Não informado'}
                    </td>
                    <td className="hidden px-4 py-3.5 text-[#94A3B8] md:table-cell">
                      {child.data_entrada ? new Intl.DateTimeFormat('pt-BR').format(new Date(`${child.data_entrada.slice(0, 10)}T12:00:00`)) : '—'}
                    </td>
                    <td className="px-3 py-3.5 md:px-4">
                      <span className={childStatusClass(child.status)}>{child.status}</span>
                    </td>
                    <td className="relative px-2 py-3.5 text-right md:px-4">
                      <div className="relative inline-block text-left" data-child-actions-root>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenActionsId((prev) => (prev === child.id ? null : child.id));
                          }}
                          disabled={isRowBusy}
                          className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-[#94A3B8] transition-colors hover:bg-white/5 hover:text-[#F1F5F9] disabled:opacity-50"
                          aria-label={`Ações para ${child.nome}`}
                          aria-expanded={isMenuOpen}
                          aria-haspopup="menu"
                        >
                          {isRowBusy ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                          ) : (
                            <MoreVertical className="h-4 w-4" aria-hidden />
                          )}
                        </button>
                        {isMenuOpen ? (
                          <div
                            role="menu"
                            className="absolute right-0 z-20 mt-1 min-w-[11.5rem] overflow-hidden rounded-xl border border-[#1E242B] bg-[#13171D] py-1 shadow-lg"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleSendCredentials(child.id, child.nome);
                              }}
                              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-bold text-emerald-400 transition-colors hover:bg-white/5"
                            >
                              <Send className="h-3.5 w-3.5 shrink-0" aria-hidden />
                              Enviar acesso
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDelete(child.id, child.nome);
                              }}
                              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-bold text-rose-400 transition-colors hover:bg-white/5"
                            >
                              <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
                              Excluir
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                  );
                })}
                {filteredChildren.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center">
                      <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-primary/20 bg-primary/10">
                        <Users className="h-6 w-6 text-primary" aria-hidden />
                      </div>
                      <p className="mt-3 text-sm font-extrabold text-[#E2E8F0]">
                        {children.length === 0 ? 'Sua corrente começa aqui' : 'Nenhum resultado encontrado'}
                      </p>
                      <p className="mx-auto mt-1 max-w-sm text-xs font-medium leading-relaxed text-[#64748B]">
                        {children.length === 0
                          ? 'Cadastre o primeiro filho de santo para organizar dados, acessos e mensalidades.'
                          : 'Tente outro nome ou ajuste o filtro de status.'}
                      </p>
                      {children.length === 0 && !isLimitReached ? (
                        <button
                          type="button"
                          onClick={openAddModal}
                          className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl bg-primary px-4 text-xs font-black text-[#080A0D]"
                        >
                          <Plus className="h-4 w-4" aria-hidden />
                          Cadastrar primeiro filho
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </AppDemoTableShell>
        </div>
          <div className="flex items-start gap-2 rounded-xl border border-[#1E242B] bg-[#12161A] p-3.5 text-[11px] text-[#94A3B8]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
            <span>
              Cada pessoa entra com o <strong className="font-bold text-[#CBD5E1]">Registro da casa e senha de acesso</strong>.
              Use Enviar acesso no card ou no menu. O botão verde reenvia em massa para quem tem WhatsApp e acesso configurado.
            </span>
          </div>
        </div>
      </div>

      }
      {/* Portal: fixed do dossiê ancora na viewport (evita drawer "gigante" no mobile). */}
      <BodyPortal>
      <AnimatePresence>
        {previewChild ? (
          <>
            <motion.button
              type="button"
              aria-label="Fechar resumo"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setPreviewChildId(null)}
              className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm"
            />
            <motion.aside
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={MODAL_TW}
              role="dialog"
              aria-modal="true"
              aria-labelledby="child-preview-title"
              className="current-person-dossier fixed inset-y-0 right-0 z-[81] flex h-[100dvh] max-h-[100dvh] w-full max-w-[27rem] flex-col overflow-hidden border-l border-[#E6DFD3] bg-[#FAF7F2] text-[#17251D] shadow-2xl"
            >
              <div className="flex shrink-0 items-center justify-between border-b border-[#E6DFD3] bg-white px-5 py-4">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#B88728]">Resumo do cadastro</p>
                  <h2 id="child-preview-title" className="mt-0.5 font-display text-base font-black text-[#17251D]">Filho de Santo</h2>
                </div>
                <button type="button" onClick={() => setPreviewChildId(null)} className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#E6DFD3] bg-white text-[#59655E] hover:border-[#D8CDBA] hover:text-[#17251D]" aria-label="Fechar">
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 space-y-4">
                <div className="flex items-center gap-3.5 rounded-lg border border-[#E6DFD3] bg-white p-4 shadow-xs">
                  <Avatar src={previewChild.foto_url} name={previewChild.nome} shape="circle" textSize="text-base" className="h-16 w-16 shrink-0 border-2 border-[#E6DFD3]" />
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate font-display text-lg font-black text-[#17251D]">{previewChild.nome}</h3>
                    <p className="mt-0.5 text-xs font-bold text-[#1F5942]">{previewChild.cargo || 'Função não informada'}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className={childStatusClass(previewChild.status)}>{previewChild.status}</span>
                      {!childHasAppAccess(previewChild) ? (
                        <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-800">
                          Sem app
                        </span>
                      ) : (
                        <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-emerald-800">
                          No app
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl border border-[#E6DFD3] bg-white p-3 shadow-xs">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[#8A958E]">Orixá de frente</p>
                    <p className="mt-1 font-display text-sm font-black text-[#17251D]">{previewChild.orixa_frente || 'Não informado'}</p>
                  </div>
                  <div className="rounded-xl border border-[#E6DFD3] bg-white p-3 shadow-xs">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[#8A958E]">Entrada na casa</p>
                    <p className="mt-1 font-display text-sm font-black text-[#17251D]">{previewChild.data_entrada ? new Intl.DateTimeFormat('pt-BR').format(new Date(`${previewChild.data_entrada.slice(0, 10)}T12:00:00`)) : 'Não informada'}</p>
                  </div>
                  <div className="col-span-2 rounded-xl border border-[#E6DFD3] bg-white p-3 shadow-xs">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[#8A958E]">Contato / WhatsApp</p>
                    <p className="mt-1 text-xs font-black text-[#17251D]">
                      {previewChild.whatsapp_phone || previewChild.telefone ? formatTelefoneBr(previewChild.whatsapp_phone || previewChild.telefone || '') : 'Não informado'}
                    </p>
                  </div>
                </div>

                <div className={cn(
                  'flex items-center gap-3 rounded-2xl border p-4 shadow-xs',
                  pendingPaymentsLoading || payments.error
                    ? 'border-[#E6DFD3] bg-white'
                    : pendingChildIds.has(previewChild.id)
                    ? 'border-rose-200 bg-rose-50'
                    : 'border-emerald-200 bg-emerald-50',
                )}>
                  {payments.error ? <AlertCircle className="h-5 w-5 text-[#8A958E]" /> : pendingPaymentsLoading
                    ? <Loader2 className="h-5 w-5 animate-spin text-[#8A958E]" />
                    : pendingChildIds.has(previewChild.id)
                      ? <AlertCircle className="h-5 w-5 text-rose-600" />
                      : <UserCheck className="h-5 w-5 text-emerald-700" />}
                  <div>
                    <p className="text-xs font-black text-[#17251D]">{payments.error ? 'Situação financeira indisponível' : pendingPaymentsLoading ? 'Carregando mensalidades…' : pendingChildIds.has(previewChild.id) ? 'Mensalidade pendente' : 'Sem mensalidade pendente'}</p>
                    <p className="text-[11px] font-semibold text-[#59655E]">{pendingPaymentsLoading ? 'Aguarde um momento…' : 'Situação financeira atual'}</p>
                  </div>
                </div>

                <div className="rounded-2xl border border-[#E6DFD3] bg-white p-4 shadow-xs">
                  <div className="flex items-center gap-2">
                    <CalendarDays className="h-4 w-4 text-[#B88728]" />
                    <p className="text-xs font-black text-[#17251D]">Data de Nascimento</p>
                  </div>
                  <p className="mt-1 text-xs font-semibold text-[#59655E]">{previewChild.data_nascimento ? new Intl.DateTimeFormat('pt-BR').format(new Date(`${previewChild.data_nascimento.slice(0, 10)}T12:00:00`)) : 'Data não informada'}</p>
                </div>
                <details className="rounded-xl border border-[#E6DFD3] bg-white p-4">
                  <summary className="cursor-pointer font-semibold">Senha e acesso</summary>
                  <MemberPasswordForm key={previewChild.id} memberId={previewChild.id} tenantId={tenantId} login={previewChild.email || previewChild.whatsapp_phone || previewChild.id} />
                </details>
              </div>

              <div className="shrink-0 space-y-2 border-t border-[#E6DFD3] bg-white p-4">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedChildId(previewChild.id);
                    setPreviewChildId(null);
                    setActiveTab('profile');
                  }}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#1F5942] px-4 text-sm font-black text-white hover:bg-[#184533] shadow-xs transition-colors"
                >
                  Ver perfil completo
                  <ArrowUpRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleSendCredentials(previewChild.id, previewChild.nome)}
                  disabled={sendingCredentialsId === previewChild.id}
                  className="inline-flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-xl border border-[#D8CDBA] bg-white px-4 py-2 text-xs font-bold text-[#17251D] hover:bg-[#FAF7F2] shadow-xs transition-colors"
                >
                  <span className="inline-flex items-center gap-2 text-xs font-black text-[#1F5942]">
                    {sendingCredentialsId === previewChild.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MessageCircle className="h-3.5 w-3.5" />}
                    {sendingCredentialsId === previewChild.id ? 'Enviando acesso…' : 'Enviar acesso via WhatsApp'}
                  </span>
                  <span className="text-[10px] font-semibold text-[#59655E]">
                    WhatsApp, E-mail ou Registro e senha de acesso
                  </span>
                </button>
              </div>
            </motion.aside>
          </>
        ) : null}
      </AnimatePresence>
      </BodyPortal>

      <MemberSelfRegistrationInvite tenantId={tenantId||user?.id||''} open={addModalOpen} onOpenChange={setAddModalOpen} showTrigger={false}/>
      </div>
    </AppPageShell>
  );
}
