import type { LucideIcon } from 'lucide-react';
import {
  BookOpen,
  CalendarDays,
  ClipboardList,
  Coffee,
  Flame,
  HandHeart,
  Home,
  Images,
  Landmark,
  LogOut,
  Megaphone,
  MessageCircle,
  Newspaper,
  Package,
  PieChart,
  Radar,
  ReceiptText,
  Settings as SettingsIcon,
  ShoppingBag,
  Smartphone,
  LifeBuoy,
  User,
  UserCircle,
  Wallet,
} from 'lucide-react';
import { showAtendimentosModule } from '../lib/tradicaoModules';
import { isCantinaEnabled } from '../lib/cantinaFeature';

export type AppNavItem = {
  id: string;
  label: string;
  icon: LucideIcon;
  filledWhenActive?: boolean;
};

/** Módulos agrupados no menu «Casa» (zelador). */
export const ZELADOR_CASA_CHILD_IDS = ['children', 'obligations', 'calendar', 'frequencia', 'mural', 'chat'] as const;

/** Sub-rotas do menu «Financeiro» (zelador). */
export const ZELADOR_FINANCIAL_CHILD_IDS = ['financial', 'financial-mensalidades', 'financial-cantina', 'financial-configs'] as const;

export const CANTINA_NAV_ITEM: AppNavItem = {
  id: 'financial-cantina',
  label: 'Cantina',
  icon: Coffee,
};
export const ZELADOR_MANAGEMENT_CHILD_IDS = [
  'reports', 'patrimony', 'documents', 'consulentes', 'atendimento-agenda',
  'journey', 'liturgical', 'development', 'camarinha',
] as const;

export const ZELADOR_FINANCIAL_ITEMS: AppNavItem[] = [
  { id: 'financial', label: 'Visão geral', icon: PieChart },
  { id: 'financial-mensalidades', label: 'Mensalidades', icon: Wallet },
  { id: 'financial-configs', label: 'Configurações Pix', icon: Smartphone },
];

export function buildZeladorFinancialItems(tenantId?: string | null, userEmail?: string | null): AppNavItem[] {
  if (isCantinaEnabled({ tenant_id: tenantId, email: userEmail }, userEmail)) {
    return [
      { id: 'financial', label: 'Visão geral', icon: PieChart },
      { id: 'financial-mensalidades', label: 'Mensalidades', icon: Wallet },
      CANTINA_NAV_ITEM,
      { id: 'financial-configs', label: 'Configurações Pix', icon: Smartphone },
    ];
  }
  return ZELADOR_FINANCIAL_ITEMS;
}

const _discardExtraBracket = [
];

export const ZELADOR_MANAGEMENT_ITEMS: AppNavItem[] = [
  { id: 'reports', label: 'Visão da casa', icon: PieChart },
  { id: 'consulentes', label: 'Atendimentos', icon: HandHeart },
  { id: 'journey', label: 'Formação da corrente', icon: Flame },
  { id: 'documents', label: 'Secretaria da casa', icon: BookOpen },
];

const MANAGEMENT_HUB_BY_TAB: Record<string, string> = {
  reports: 'reports',
  consulentes: 'consulentes',
  'atendimento-agenda': 'consulentes',
  journey: 'journey',
  development: 'journey',
  camarinha: 'journey',
  documents: 'documents',
  patrimony: 'documents',
  liturgical: 'documents',
};

/** Mantém o grupo correto destacado quando uma rotina interna está aberta. */
export function managementHubFromTab(tab: string): string {
  if (isFinancialNavTab(tab)) return 'financial';
  return MANAGEMENT_HUB_BY_TAB[tab] || tab;
}

export type ZeladorNavEntry =
  | { type: 'item'; item: AppNavItem }
  | { type: 'casa'; label: string; icon: LucideIcon; items: AppNavItem[] }
  | { type: 'financial'; label: string; icon: LucideIcon; items: AppNavItem[] }
  | { type: 'library'; label: string; icon: LucideIcon; items: AppNavItem[] }
  | { type: 'management'; label: string; icon: LucideIcon; items: AppNavItem[] };

/** Mapeia id de navegação para feature de plano (sub-rotas do financeiro → `financial`). */
export function navItemPlanFeature(itemId: string): string {
  if (itemId === 'financial' || itemId.startsWith('financial-')) return 'financial';
  if (itemId === 'obligations') return 'children';
  if (itemId === 'frequencia') return 'gestao_eventos';
  if (itemId === 'radar') return 'radar';
  return itemId;
}

export type FinancialSubview = 'overview' | 'mensalidades' | 'cantina' | 'configs';

export function isFinancialNavTab(tab: string): boolean {
  return tab === 'financial' || tab.startsWith('financial-');
}

export function financialSubviewFromTab(tab: string): FinancialSubview {
  if (tab === 'financial-mensalidades') return 'mensalidades';
  if (tab === 'financial-cantina') return 'cantina';
  if (tab === 'financial-configs') return 'configs';
  return 'overview';
}

const ZELADOR_CORE: AppNavItem[] = [
  { id: 'dashboard', label: 'Início', icon: Home, filledWhenActive: true },
  { id: 'children', label: 'Filhos de Santo', icon: User },
  { id: 'obligations', label: 'Obrigações', icon: Flame },
  { id: 'financial', label: 'Financeiro', icon: PieChart },
  { id: 'calendar', label: 'Giras', icon: CalendarDays },
  { id: 'frequencia', label: 'Frequência', icon: ClipboardList },
  { id: 'mural', label: 'Comunicados', icon: Megaphone },
  { id: 'chat', label: 'Mensagens', icon: MessageCircle },
  { id: 'gallery', label: 'Galeria', icon: Images },
  { id: 'inventory', label: 'Almoxarifado', icon: Package },
  { id: 'library', label: 'Biblioteca', icon: BookOpen },
  { id: 'store', label: 'Loja', icon: ShoppingBag },
  { id: 'radar', label: 'Radar', icon: Radar },
  { id: 'subscription', label: 'Minha assinatura', icon: ReceiptText },
  { id: 'settings', label: 'Configurações', icon: SettingsIcon },
  { id: 'suporte', label: 'Suporte', icon: LifeBuoy },
];

export function buildZeladorNavItems(tradicao?: string | null): AppNavItem[] {
  const tradition: AppNavItem[] = [];
  if (showAtendimentosModule(tradicao)) {
    tradition.push({ id: 'atendimentos', label: 'Atendimentos', icon: HandHeart });
  }
  if (tradition.length === 0) return ZELADOR_CORE;
  const storeIdx = ZELADOR_CORE.findIndex((i) => i.id === 'store');
  const beforeStore = ZELADOR_CORE.slice(0, storeIdx);
  const storeAndAfter = ZELADOR_CORE.slice(storeIdx);
  return [...beforeStore, ...tradition, ...storeAndAfter];
}

/** Menu do zelador com grupos «Casa» e «Financeiro» para caber sem scroll horizontal. */
export function buildZeladorNavEntries(tradicao?: string | null, tenantId?: string | null, userEmail?: string | null): ZeladorNavEntry[] {
  const items = [...buildZeladorNavItems(tradicao)];
  if(tenantId==='fad75b91-d2eb-4805-b5a3-c19e8a073bed')items.splice(2,0,{id:'care',label:'Consulentes e atendimentos',icon:HandHeart});
  const casaSet = new Set<string>(ZELADOR_CASA_CHILD_IDS);
  const managementSet = new Set<string>(ZELADOR_MANAGEMENT_CHILD_IDS);
  const casaItems = ZELADOR_CASA_CHILD_IDS.map((id) => items.find((i) => i.id === id)).filter(
    (i): i is AppNavItem => i != null,
  );

  const entries: ZeladorNavEntry[] = [];
  let casaInserted = false;
  let managementInserted = false;

  for (const item of items) {
    if (casaSet.has(item.id)) {
      if (!casaInserted) {
        entries.push({
          type: 'casa',
          label: 'Casa',
          icon: Landmark,
          items: casaItems,
        });
        casaInserted = true;
      }
      continue;
    }
    if (managementSet.has(item.id)) {
      if (!managementInserted) {
        entries.push({ type: 'management', label: 'Rotinas da casa', icon: ClipboardList, items: ZELADOR_MANAGEMENT_ITEMS });
        managementInserted = true;
      }
      continue;
    }
    if (item.id === 'financial') {
      entries.push({
        type: 'financial',
        label: 'Financeiro',
        icon: PieChart,
        items: buildZeladorFinancialItems(tenantId, userEmail),
      });
      continue;
    }
    entries.push({ type: 'item', item });
  }

  return entries;
}

/** Todos os itens selecionáveis (inclui filhos de grupos) para breadcrumb e estado ativo. */
export function flattenZeladorNavEntries(entries: ZeladorNavEntry[]): AppNavItem[] {
  const flat: AppNavItem[] = [];
  for (const entry of entries) {
    if (entry.type === 'item') flat.push(entry.item);
    else flat.push(...entry.items);
  }
  return flat;
}

export const FILHO_NAV: AppNavItem[] = [
  { id: 'profile', label: 'Início', icon: UserCircle },
  { id: 'obrigacoes', label: 'Obrigações', icon: Flame },
  { id: 'financial', label: 'Mensalidade', icon: Wallet },
  { id: 'calendar', label: 'Giras', icon: CalendarDays },
  { id: 'library', label: 'Biblioteca', icon: BookOpen },
  { id: 'store', label: 'Loja', icon: ShoppingBag },
  { id: 'mural', label: 'Comunicados', icon: Newspaper },
  { id: 'chat', label: 'Conversas', icon: MessageCircle },
];

export { LogOut };
