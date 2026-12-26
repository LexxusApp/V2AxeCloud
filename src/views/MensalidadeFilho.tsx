import React, { useState, useEffect, useRef } from 'react';
import { 
  DollarSign, 
  Wallet, 
  Clock, 
  CheckCircle2, 
  AlertCircle, 
  Zap, 
  Loader2, 
  Receipt,
  ArrowRight,
  CalendarDays,
  Upload,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { supabase } from '../lib/supabase';
import { authFetch } from '../lib/authenticatedFetch';
import {fetchAllFinancialTransactions} from '../lib/financialTransactions';
import { cn } from '../lib/utils';
import PixPaymentModal, { PixConfig } from '../components/PixPaymentModal';
import { AppPageShell } from '../components/app/AppTopNav';
import { AppDemoCard, AppDemoPanelHeader, AppPrimaryButton } from '../components/ui/appDemoUi';
import { filhoKickerClass, filhoPanelClass, filhoPanelInsetClass } from '../lib/filhoUiTokens';
import { MensalidadeCardSkeleton } from '../components/Skeleton';
import { isPaidMensalidadeFinanceRow } from '../lib/mensalidadeFinanceRow';
import { readStaleCache, writeStaleCache, clearStaleCacheKey } from '../lib/staleCache';
import { format, setDate, addMonths, isBefore } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { isPendingMonthlyEntry } from '../../lib/manualFinance';
import ReceiptReviewPanel from '../components/financial/ReceiptReviewPanel';
import {receiptRequest,signalReceiptUpdate,useReceiptReviews} from '../lib/receiptReviewClient';
import {showHouseToast} from '../lib/houseToast';
import FilhoMonthlyExperience from '../components/filho/FilhoMonthlyExperience';
import {useMercadoPagoConnection} from '../components/payments/MercadoPagoConnection';
import MercadoPagoMonthlyDialog from '../components/payments/MercadoPagoMonthlyDialog';

interface MensalidadeFilhoProps {
  user: any;
  tenantData?: any;
  setActiveTab: (tab: string) => void;
}

const MENSALIDADE_VALOR_PADRAO = 89.9;

function comprovanteFileToBase64(file: File): Promise<{ base64: string; contentType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1]! : result;
      resolve({ base64, contentType: file.type || 'image/jpeg' });
    };
    reader.onerror = () => reject(new Error('Falha ao ler a imagem do comprovante.'));
    reader.readAsDataURL(file);
  });
}

type MensalidadeCachePayload = {
  filho: any;
  valorMensalidadeConfig: number;
  pendingMensalidade: any;
  diaVencimento: number;
  pixConfig: PixConfig | null;
  pixFetched: boolean;
  mensalidades: any[];
  pendingList?: any[];
  linkedTransactions?: any[];
};

export default function MensalidadeFilho({ user, tenantData, setActiveTab }: MensalidadeFilhoProps) {
  const [filho, setFilho] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [mensalidades, setMensalidades] = useState<any[]>([]);
  const [linkedTransactions, setLinkedTransactions] = useState<any[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadingScope = useRef<string | null>(null);
  const [pendingMensalidade, setPendingMensalidade] = useState<any>(null);
  const [pendingMensalidadesList, setPendingMensalidadesList] = useState<any[]>([]);
  const [selectedPixItem, setSelectedPixItem] = useState<any>(null);
  const [valorMensalidadeConfig, setValorMensalidadeConfig] = useState(MENSALIDADE_VALOR_PADRAO);
  
  const [pixConfig, setPixConfig] = useState<PixConfig | null>(null);
  const [diaVencimento, setDiaVencimento] = useState<number>(10);
  const [loadingPix, setLoadingPix] = useState(false);
  const [pixFetched, setPixFetched] = useState(false);
  const [pixModalOpen, setPixModalOpen] = useState(false);
  const [mensalidadeAtiva, setMensalidadeAtiva] = useState(true);
  const [comprovanteUploading, setComprovanteUploading] = useState(false);
  const comprovanteInputRef = useRef<HTMLInputElement>(null);
  const [cpfDraft, setCpfDraft] = useState('');
  const [cpfSaving, setCpfSaving] = useState(false);
  const [cpfError, setCpfError] = useState<string | null>(null);
  const [dynamicPixPayload, setDynamicPixPayload] = useState<string | null>(null);
  const [dynamicPixTxid, setDynamicPixTxid] = useState<string | null>(null);
  const [dynamicPixValor, setDynamicPixValor] = useState<number | null>(null);
  const [isAutoPilot, setIsAutoPilot] = useState<boolean>(false);

  const tenantId = tenantData?.tenant_id;
  const mpConnection=useMercadoPagoConnection(tenantId);
  const [mpDebt,setMpDebt]=useState<any>(null);
  useEffect(()=>setMpDebt(null),[tenantId,user?.id]);
  const userId = user?.id;
  const receiptFeed=useReceiptReviews(userId,tenantId,Boolean(userId&&tenantId),'todos');
  const [selectedReceiptId,setSelectedReceiptId]=useState('');
  const receiptDebt=useRef('');
  const uploadRequest=useRef<{key:string;id:string}|null>(null);
  const uploadingRef=useRef(false);
  const [receiptMessage,setReceiptMessage]=useState('');
  const submittedReceipt=useRef<string|null>(null);
  const receiptSnapshot=useRef<{scope:string;statuses:Map<string,string>}>({scope:'',statuses:new Map()});
  const receiptScope=useRef(`${userId}:${tenantId}`);receiptScope.current=`${userId}:${tenantId}`;
  useEffect(()=>{setReceiptMessage('');setSelectedReceiptId('');receiptDebt.current='';uploadRequest.current=null;submittedReceipt.current=null;},[userId,tenantId]);
  useEffect(()=>{
    const scope=`${userId}:${tenantId}`,previous=receiptSnapshot.current;
    const changed=receiptFeed.rows.some(row=>row.status!=='em_analise'&&(row.id===submittedReceipt.current||(previous.scope===scope&&previous.statuses.get(row.id)==='em_analise')));
    receiptSnapshot.current={scope,statuses:new Map(receiptFeed.rows.map(row=>[row.id,row.status] as const))};
    if(!changed)return;
    submittedReceipt.current=null;
    setReceiptMessage('');
    void fetchData();
  },[receiptFeed.rows,userId,tenantId]);
  function requestReceipt(id:string){receiptDebt.current=id;setSelectedReceiptId(id);comprovanteInputRef.current?.click();}
  useEffect(()=>{if(!pendingMensalidadesList.some(item=>item.id===selectedReceiptId))setSelectedReceiptId(pendingMensalidadesList[0]?.id||'');},[pendingMensalidadesList,selectedReceiptId]);

  useEffect(() => {
    if (!userId || !tenantId) {
      setLoading(true);
      return;
    }
    const cacheKey = `mensalidade_${userId}_${tenantId}`;
    const cached = readStaleCache<MensalidadeCachePayload>(cacheKey);
    if (cached) {
      setFilho(cached.filho);
      setValorMensalidadeConfig(cached.valorMensalidadeConfig);
      setPendingMensalidade(cached.pendingMensalidade);
      setPendingMensalidadesList(cached.pendingList || []);
      setLinkedTransactions(cached.linkedTransactions || []);
      setDiaVencimento(cached.diaVencimento);
      setPixConfig(cached.pixConfig);
      setPixFetched(cached.pixFetched);
      setMensalidades(cached.mensalidades);
      setLoading(false);
    } else {
      setLoading(true);
    }
    void fetchData();
    const refresh = () => { if (document.visibilityState === 'visible') void fetchData(); };
    const interval = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('axecloud:finance-updated', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('axecloud:finance-updated', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [userId, tenantId]);

  async function fetchData() {
    if (!userId || !tenantId) return;
    const scope = `${userId}:${tenantId}`;
    if (loadingScope.current === scope) return;
    loadingScope.current = scope;
    setLoadError(null);
    const cacheKey = `mensalidade_${userId}_${tenantId}`;
    clearStaleCacheKey(cacheKey);

    let snapValor = MENSALIDADE_VALOR_PADRAO;
    let snapPending: any = null;
    let snapDia = 10;
    let snapPix: PixConfig | null = null;

    try {
      // The authenticated API resolves both personal and shadow-email logins.
      const profileRes = await authFetch('/api/v1/filho/profile');
      const profileJson = await profileRes.json();
      if (!profileRes.ok || !profileJson.data?.id) throw new Error(profileJson.error || 'Perfil do membro não encontrado.');
      const childData = profileJson.data;

      setFilho(childData);
      const existingCpf = String(childData?.cpf || '').replace(/\D/g, '');
      setCpfDraft(existingCpf.length === 11 ? existingCpf : existingCpf.slice(0, 6));
      setCpfError(null);

      // Buscar Configurações de Pix e Valor do Zelador via API (bypass RLS)
      try {
        const pixRes = await authFetch(`/api/v1/financial/pix-config?tenantId=${encodeURIComponent(tenantId)}`);
        if (!pixRes.ok) {
          const body = await pixRes.text().catch(() => '');
          throw new Error(`Pix config HTTP ${pixRes.status}: ${body}`);
        }

        const { data: pixData } = await pixRes.json();
        if (pixData) {
          const ativa = pixData.mensalidade_ativa !== false;
          setMensalidadeAtiva(ativa);
          const configuredValue = Number(pixData.valor_mensalidade);
          if (!Number.isNaN(configuredValue) && configuredValue > 0 && ativa) {
            snapValor = configuredValue;
            setValorMensalidadeConfig(configuredValue);
          }
          snapPending = null;
          setPendingMensalidade(null);
          if (pixData.dia_vencimento) {
            snapDia = Number(pixData.dia_vencimento);
            setDiaVencimento(snapDia);
          }
          if (pixData.chave_pix) {
            snapPix = {
              chave_pix: pixData.chave_pix,
              tipo_chave: pixData.tipo_chave,
              nome_beneficiario: pixData.nome_beneficiario,
              cidade: pixData.cidade
            };
            setPixConfig(snapPix);
          } else {
            setPixConfig(null);
          }
        } else {
          setPixConfig(null);
        }
      } catch (err) {
        console.error('Erro ao carregar configuração Pix do filho:', err);
        setPixConfig(null);
      } finally {
        setPixFetched(true);
      }

      let mensalidadesList: any[] = [];
      let pendingItemsList: any[] = [];
      let linkedList: any[] = [];
      try {
        if (childData?.id) {
          const { data: sess } = await supabase.auth.getSession();
          const token = sess.session?.access_token;
          const txParams = new URLSearchParams({
            tenantId,
            userId,
            userRole: "filho",
          });
          const em = String(user?.email || "").trim();
          if (em) txParams.set("userEmail", em);
          const txHeaders: Record<string, string> = {};
          if (token) txHeaders.Authorization = `Bearer ${token}`;
          const {data:txs} = await fetchAllFinancialTransactions<any>(
            url=>authFetch(url,{headers:txHeaders,cache:'no-store'}),`/api/transactions?${txParams.toString()}`,
          );
          {
            const now = new Date();
            const y = now.getFullYear();
            const mo = now.getMonth();

            // Cobranças pendentes registradas no banco para este filho (inclusive meses passados/juros)
            const belongsToChild = (t: any) => t.filho_id === childData.id || String(t.descricao || '').includes('(ID:' + childData.id + ')');
            const rawPending = txs.filter(t => belongsToChild(t) && isPendingMonthlyEntry(t));
            linkedList = txs.filter(t => belongsToChild(t) && t.categoria !== 'Mensalidade');
            setLinkedTransactions(linkedList);

            // Mensalidades já pagas confirmadas
            const paidThisMonth = txs.some((t) => {
              if (!isPaidMensalidadeFinanceRow(t)) return false;
              const d = new Date(t.data);
              if (d.getFullYear() !== y || d.getMonth() !== mo) return false;
              if (t.filho_id === childData.id) return true;
              return String(t.descricao || "").includes("(ID:" + childData.id + ")");
            });

            mensalidadesList = txs
              .filter((t) => isPaidMensalidadeFinanceRow(t))
              .sort((a, b) => new Date(b.data).getTime() - new Date(a.data).getTime())
              .map((t) => ({
                id: t.id,
                descricao: t.descricao || "Mensalidade",
                valor: Number(t.valor) || 0,
                data: t.data,
                status: "pago",
              }));
            setMensalidades(mensalidadesList);


            if (rawPending.length > 0) {
              pendingItemsList = rawPending
                .sort((a, b) => new Date(a.data).getTime() - new Date(b.data).getTime())
                .map((t) => ({
                  id: t.id,
                  descricao: t.descricao || "Mensalidade do terreiro",
                  valor: Number(t.valor) || snapValor,
                  data: t.data_vencimento || t.data,
                  status: "pendente",
                }));
              snapPending = pendingItemsList[0];
            } else {
              snapPending = null;
              pendingItemsList = [];
            }
            setPendingMensalidade(snapPending);
            setPendingMensalidadesList(pendingItemsList);
          }
        } else {
          setMensalidades([]);
        }
      } catch (e) {
        throw e;
      }

      writeStaleCache(cacheKey, {
        filho: childData,
        valorMensalidadeConfig: snapValor,
        pendingMensalidade: snapPending,
        diaVencimento: snapDia,
        pixConfig: snapPix,
        pixFetched: true,
        mensalidades: mensalidadesList,
        pendingList: pendingItemsList, linkedTransactions: linkedList,
      });
    } catch (error) {
      console.error('Erro ao carregar mensalidade do filho:', error);
      setLoadError(error instanceof Error ? error.message : 'Erro ao atualizar seus lançamentos.');
    } finally {
      if (loadingScope.current === scope) loadingScope.current = null;
      setLoading(false);
    }
  }

  const ensurePixConfig = async () => {
    if (!tenantId) return;
    setLoadingPix(true);
    try {
      const res = await authFetch(`/api/v1/financial/pix-config?tenantId=${encodeURIComponent(tenantId)}`);
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Pix config HTTP ${res.status}: ${body}`);
      }
      const { data } = await res.json();
      if (data?.chave_pix) {
        setPixConfig({
          chave_pix: data.chave_pix,
          tipo_chave: data.tipo_chave,
          nome_beneficiario: data.nome_beneficiario,
          cidade: data.cidade
        });
        if (data.dia_vencimento) setDiaVencimento(Number(data.dia_vencimento));
      } else {
        setPixConfig(null);
      }
    } catch (err) {
      setPixConfig(null);
      console.error('Error fetching pix config:', err);
    } finally {
      setLoadingPix(false);
      setPixFetched(true);
    }
  };

  const openPixModal = async (item?: any) => {
    const targetItem = item || pendingMensalidade;
    setSelectedPixItem(targetItem);
    setDynamicPixPayload(null);
    setDynamicPixTxid(null);
    setDynamicPixValor(null);
    setIsAutoPilot(false);
    setPixModalOpen(true);
    await ensurePixConfig();

    // Se for o terreiro piloto (vendasmercadolivrev1@gmail.com), tenta gerar Pix dinâmico com baixa automática
    if (tenantId && targetItem?.id) {
      try {
        const res = await authFetch('/api/v1/financial/mensalidade/dynamic-pix', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tenant_id: tenantId,
            mensalidade_id: targetItem.id,
            filho_id: filho?.id,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.isPilot && data.success && data.copyPaste) {
            setDynamicPixPayload(data.copyPaste);
            setDynamicPixTxid(data.txid);
            const parsedVal = Number(data.valor);
            setDynamicPixValor(Number.isFinite(parsedVal) && parsedVal > 0 ? parsedVal : null);
            setIsAutoPilot(true);
          }
        }
      } catch (err) {
        console.warn('[MensalidadeFilho] Fallback para Pix estático padrão:', err);
      }
    }
  };

  useEffect(() => {
    if (!pixModalOpen || !dynamicPixTxid || !isAutoPilot || !tenantId) return;

    let active = true;
    const interval = setInterval(async () => {
      try {
        const res = await authFetch(
          `/api/v1/financial/mensalidade/dynamic-pix-status?tenantId=${encodeURIComponent(tenantId)}&txid=${encodeURIComponent(dynamicPixTxid)}`
        );
        if (!res.ok) return;
        const data = await res.json();
        if (data.paid && active) {
          clearInterval(interval);
          setPixModalOpen(false);
          showHouseToast('Pagamento confirmado! Sua mensalidade foi baixada automaticamente. Axé!', 'success');
          void fetchData();
        }
      } catch (e) {
        // Silencia erros transitórios no poll
      }
    }, 3000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [pixModalOpen, dynamicPixTxid, isAutoPilot, tenantId]);

  async function handleSaveFullCpf() {
    const digits = cpfDraft.replace(/\D/g, '');
    if (digits.length !== 11) {
      setCpfError('Informe o CPF completo com 11 dígitos.');
      return;
    }
    setCpfSaving(true);
    setCpfError(null);
    try {
      const res = await authFetch('/api/v1/filho/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cpf: digits }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(String(body.error || 'Não foi possível salvar o CPF.'));
      }
      setFilho((prev: any) => ({ ...(prev || {}), cpf: digits, ...(body.data || {}) }));
      setCpfDraft(digits);
      const { showHouseToast } = await import('../lib/houseToast');
      showHouseToast('CPF completo salvo · agora pode enviar o comprovante');
    } catch (error: unknown) {
      setCpfError(error instanceof Error ? error.message : 'Erro ao salvar CPF.');
    } finally {
      setCpfSaving(false);
    }
  }

  async function handleEnviarComprovante(file: File) {
    if(!tenantId||uploadingRef.current)return;
    const debtId=receiptDebt.current||selectedReceiptId;
    if(!debtId||!pendingMensalidadesList.some(item=>item.id===debtId)){setReceiptMessage('Escolha a mensalidade antes de enviar.');return;}
    if(!['image/jpeg','image/png','image/webp','application/pdf'].includes(file.type)||!file.size||file.size>5*1024*1024){setReceiptMessage('Envie JPEG, PNG, WebP ou PDF de até 5 MB.');return;}
    const scope=`${userId}:${tenantId}`,key=`${scope}:${debtId}:${file.name}:${file.size}:${file.lastModified}`;
    if(uploadRequest.current?.key!==key)uploadRequest.current={key,id:crypto.randomUUID()};
    uploadingRef.current=true;setComprovanteUploading(true);setReceiptMessage('');
    try{
      const {base64,contentType}=await comprovanteFileToBase64(file);
      if(receiptScope.current!==scope)return;
      const body=await receiptRequest('/api/v1/financeiro/validar-comprovante',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({tenant_id:tenantId,workflow:'manual_review_v1',financeiro_id:debtId,request_id:uploadRequest.current.id,fileData:base64,contentType}),
      },45_000);
      if(!body.data?.id)throw Error('O recebimento não foi confirmado. Tente novamente.');
      if(receiptScope.current!==scope)return;
      submittedReceipt.current=body.data.id;
      setReceiptMessage(`${body.message||'Comprovante recebido para análise do zelador.'} Protocolo ${String(body.data.id).slice(0,8).toUpperCase()}.`);
      showHouseToast(body.data.status==='em_analise'?'Comprovante recebido para análise do zelador.':'Situação do comprovante atualizada.');signalReceiptUpdate();void receiptFeed.refresh();
    }catch(error){if(receiptScope.current===scope)setReceiptMessage(error instanceof Error?error.message:'Não foi possível enviar. Tente novamente.');}
    finally{uploadingRef.current=false;setComprovanteUploading(false);if(comprovanteInputRef.current)comprovanteInputRef.current.value='';}
  }

  if (loading && filho == null) {
    return (
      <AppPageShell>
        <AppDemoPanelHeader title="Minhas mensalidades" description="Controle suas contribuições com o terreiro." />
        <MensalidadeCardSkeleton />
      </AppPageShell>
    );
  }

  const pixNotConfigured = pixFetched && !loadingPix && !pixConfig?.chave_pix;
  const needsFullCpf = String(filho?.cpf || '').replace(/\D/g, '').length !== 11;

  const monthlyExperience = true;
  if (monthlyExperience) {
    return (
      <AppPageShell fullWidth>
        {loadError && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">{loadError} <button type="button" className="underline font-bold" onClick={() => void fetchData()}>Tentar novamente</button></div>}
        {receiptMessage&&<p role="status" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">{receiptMessage}</p>}
        <FilhoMonthlyExperience
          active={mensalidadeAtiva || pendingMensalidadesList.length > 0}
          pending={pendingMensalidade}
          pendingList={pendingMensalidadesList}
          configuredValue={valorMensalidadeConfig}
          dueDay={diaVencimento}
          pixConfig={pixConfig}
          pixUnavailable={pixNotConfigured&&!mpConnection?.connected}
          onlinePayment={!!mpConnection?.connected}
          uploading={comprovanteUploading}
          needsFullCpf={needsFullCpf}
          cpfDraft={cpfDraft}
          cpfSaving={cpfSaving}
          cpfError={cpfError}
          history={mensalidades}
          linkedTransactions={linkedTransactions}
          selectedReceiptId={selectedReceiptId}
          onSelectReceiptId={setSelectedReceiptId}
          onRequestReceipt={requestReceipt}
          receiptOpenIds={receiptFeed.openIds}
          receiptInputRef={comprovanteInputRef}
          onOpenPix={() => mpConnection?.connected&&pendingMensalidade?setMpDebt(pendingMensalidade):void openPixModal()}
          onOpenPixItem={(item) => mpConnection?.connected?setMpDebt(item):void openPixModal(item)}
          onSelectReceipt={(file) => void handleEnviarComprovante(file)}
          onTalkToHouse={() => setActiveTab('chat')}
          onCpfDraftChange={(value) => {
            setCpfDraft(value);
            setCpfError(null);
          }}
          onSaveCpf={() => void handleSaveFullCpf()}
        />
        {mpDebt&&tenantId&&<MercadoPagoMonthlyDialog key={`${tenantId}:${mpDebt.id}`} tenantId={tenantId} debt={mpDebt} payer={{email:filho?.email||user?.email,cpf:filho?.cpf}} onClose={()=>setMpDebt(null)} onPaid={()=>void fetchData()}/>}
        <section className="my-6 rounded-xl border border-[#E0D7C6] bg-white p-4 sm:p-6"><ReceiptReviewPanel feed={receiptFeed} tenantId={tenantId||''} admin={false}/></section>
        <PixPaymentModal
          open={pixModalOpen}
          onClose={() => setPixModalOpen(false)}
          loading={loadingPix}
          pixConfig={pixConfig}
          payload={dynamicPixPayload || undefined}
          notice={isAutoPilot ? "⚡ Baixa Automática Ativa: Pagamento identificado sozinho em poucos segundos!" : undefined}
          valor={dynamicPixValor ?? (selectedPixItem?.valor || pendingMensalidade?.valor || valorMensalidadeConfig)}
          descricao={selectedPixItem?.descricao || "Mensalidade Terreiro"}
          txid={dynamicPixTxid || "***"}
          vencimento={(() => {
            if (selectedPixItem?.data) {
              const d = new Date(selectedPixItem.data.length === 10 ? selectedPixItem.data + 'T00:00:00' : selectedPixItem.data);
              if (!Number.isNaN(d.getTime())) return format(d, "dd/MM/yyyy");
            }
            const hoje = new Date();
            let venc = setDate(hoje, diaVencimento);
            if (isBefore(venc, hoje)) venc = setDate(addMonths(hoje, 1), diaVencimento);
            return format(venc, "dd/MM/yyyy");
          })()}
        />
      </AppPageShell>
    );
  }

  if (!loading && pixFetched && !mensalidadeAtiva) {
    return (
      <AppPageShell>
        <AppDemoPanelHeader
          title="Minhas mensalidades"
          description="Seu terreiro não utiliza cobrança de mensalidade fixa no momento."
        />
        <AppDemoCard className="py-12 text-center">
          <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-primary" aria-hidden />
          <p className="text-sm font-bold text-[#F1F5F9]">Mensalidade não habilitada</p>
          <p className="mx-auto mt-2 max-w-md text-sm text-[#94A3B8]">
            A zeladoria desativou a cobrança mensal neste terreiro. Se tiver dúvidas, fale diretamente com a diretoria da casa.
          </p>
        </AppDemoCard>
      </AppPageShell>
    );
  }

  return (
    <AppPageShell>
      <AppDemoPanelHeader title="Minhas mensalidades" description="Controle suas contribuições com o terreiro." />

      <div className="filho-monthly-page space-y-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          
          {/* Main Payment Section */}
          <div className="lg:col-span-8 space-y-8">
            {/* Status Card */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              className={cn(
                filhoPanelClass,
                'relative overflow-hidden p-6 sm:p-8',
                pendingMensalidade ? 'border-amber-500/20' : 'border-emerald-500/20',
              )}
            >
              <div className="relative z-10 flex flex-col justify-between gap-8 md:flex-row md:items-center">
                <div className="space-y-4">
                  <div
                    className={cn(
                      'inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest',
                      pendingMensalidade
                        ? 'border-amber-500/25 bg-amber-500/10 text-amber-400'
                        : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400',
                    )}
                  >
                    {pendingMensalidade ? <AlertCircle className="h-3 w-3" /> : <CheckCircle2 className="h-3 w-3" />}
                    {pendingMensalidade ? 'Contribuição pendente' : 'Contribuição em dia'}
                  </div>
                  <h3 className="text-2xl font-bold text-[#F1F5F9] sm:text-3xl">
                    {pendingMensalidade
                      ? `R$ ${Number(pendingMensalidade.valor).toFixed(2).replace('.', ',')}`
                      : 'Mensalidade do mês quitada'}
                  </h3>
                  <p className="max-w-sm text-sm leading-relaxed text-[#94A3B8]">
                    {pendingMensalidade
                      ? 'Sua contribuição mensal ajuda a manter o axé da casa. Use o Pix para pagar com segurança.'
                      : 'Obrigado pela dedicação. Sua mensalidade está em dia — axé!'}
                  </p>
                  {diaVencimento > 0 ? (
                    <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-primary/90">
                      <CalendarDays className="h-3.5 w-3.5" />
                      Vencimento: dia {diaVencimento} de cada mês
                    </p>
                  ) : null}
                </div>

                {pendingMensalidade ? (
                  <div className="flex flex-col gap-3">
                    <AppPrimaryButton
                      type="button"
                      onClick={openPixModal}
                      disabled={pixNotConfigured && pixFetched}
                      className={cn(
                        'inline-flex items-center justify-center gap-2 px-8 py-3.5 text-xs uppercase tracking-widest',
                        pixNotConfigured && pixFetched && 'cursor-not-allowed opacity-50',
                      )}
                    >
                      <Zap className="h-4 w-4 fill-current" />
                      Visualizar QR Code Pix
                    </AppPrimaryButton>
                    <input
                      ref={comprovanteInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      className="hidden"
                      disabled={comprovanteUploading}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleEnviarComprovante(file);
                      }}
                    />
                    <button
                      type="button"
                      disabled={comprovanteUploading}
                      onClick={() => comprovanteInputRef.current?.click()}
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#1E242B] bg-[#13171D] px-8 py-3.5 text-xs font-bold uppercase tracking-widest text-[#F1F5F9] transition hover:border-primary/30 hover:text-primary disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {comprovanteUploading ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      ) : (
                        <Upload className="h-4 w-4" aria-hidden />
                      )}
                      {comprovanteUploading ? 'Analisando comprovante…' : 'Enviar comprovante'}
                    </button>
                    <p className="text-center text-[10px] font-medium leading-relaxed text-[#64748B]">
                      Já pagou? Envie o print do Pix para confirmar automaticamente.
                    </p>
                    {pixNotConfigured ? (
                      <p className="text-center text-[10px] font-bold uppercase tracking-wider text-amber-400">
                        Terreiro ainda não cadastrou chave Pix
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {pendingMensalidade && pixConfig ? (
                <div className="relative z-10 mt-8 space-y-4 border-t border-[#1E242B] pt-8">
                  <div className="flex items-center gap-2 text-primary">
                    <DollarSign className="h-5 w-5" />
                    <h4 className="text-sm font-bold uppercase tracking-widest">Dados de pagamento</h4>
                  </div>
                  <div className={cn(filhoPanelInsetClass, 'flex flex-col items-center gap-6 p-5 md:flex-row md:items-start')}>
                    <div className="flex h-32 w-32 shrink-0 items-center justify-center rounded-xl border border-[#1E242B] bg-[#13171D] p-3 text-center text-[10px] font-bold uppercase leading-snug text-[#64748B]">
                      Use o botão acima para ver o QR Code
                    </div>
                    <div className="min-w-0 flex-1 space-y-4">
                      <div>
                        <p className={filhoKickerClass}>Favorecido</p>
                        <p className="mt-1 font-semibold text-[#F1F5F9]">{pixConfig.nome_beneficiario || 'Terreiro'}</p>
                      </div>
                      <div>
                        <p className={filhoKickerClass}>Chave Pix ({pixConfig.tipo_chave})</p>
                        <div className="mt-1 flex items-center gap-3">
                          <code className="break-all rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 font-mono text-xs text-primary">
                            {pixConfig.chave_pix}
                          </code>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(pixConfig.chave_pix);
                              alert('Chave Pix copiada!');
                            }}
                            className="shrink-0 rounded-lg border border-[#1E242B] bg-[#13171D] p-2 text-primary transition-colors hover:border-primary/30"
                            title="Copiar chave"
                          >
                            <Receipt className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}
            </motion.div>

            {/* History Table */}
            <div className="space-y-6">
              <h4 className="flex items-center gap-3 text-lg font-bold text-[#F1F5F9]">
                <Receipt className="h-5 w-5 text-primary" />
                Histórico de contribuições
              </h4>
              
              <div className="grid gap-4">
                {mensalidades.length > 0 ? (
                  mensalidades.map((item, idx) => (
                    <motion.div 
                      key={item.id}
                      initial={{ opacity: 0, x: -20 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: idx * 0.05 }}
                      className={cn(filhoPanelClass, 'flex flex-col justify-between gap-4 p-5 transition-colors hover:border-[#2F3643] md:flex-row md:items-center')}
                    >
                      <div className="flex items-center gap-5">
                        <div className={cn(
                          "w-12 h-12 rounded-2xl flex items-center justify-center transition-colors shadow-lg",
                          item.status === 'pago' ? "bg-emerald-500/10 text-emerald-500 shadow-emerald-500/5" : "bg-primary/10 text-primary shadow-primary/5"
                        )}>
                          {item.status === 'pago' ? <CheckCircle2 className="w-6 h-6" /> : <Clock className="w-6 h-6" />}
                        </div>
                        <div>
                          <p className="text-white font-bold">{item.descricao || 'Mensalidade'}</p>
                          <p className="text-xs text-gray-500 font-bold uppercase tracking-widest mt-1">
                            {item.data ? format(new Date(item.data), "dd 'de' MMMM, yyyy", { locale: ptBR }) : 'Data não informada'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between md:justify-end gap-10">
                        <div className="text-right">
                          <p className="text-lg font-black text-white">R$ {Number(item.valor).toFixed(2).replace('.', ',')}</p>
                          <p className={cn(
                            "text-[10px] font-black uppercase tracking-widest mt-0.5",
                            item.status === 'pago' ? "text-emerald-500" : "text-primary"
                          )}>
                            {item.status === 'pago' ? "Confirmado" : "Pendente"}
                          </p>
                        </div>
                        <ArrowRight className="w-5 h-5 text-gray-700 group-hover:text-primary transition-colors group-hover:translate-x-1" />
                      </div>
                    </motion.div>
                  ))
                ) : (
                  <AppDemoCard className="text-center space-y-4">
                    <Wallet className="w-12 h-12 text-gray-700 mx-auto" />
                    <p className="text-gray-500 font-medium italic">Nenhuma mensalidade registrada até o momento.</p>
                  </AppDemoCard>
                )}
              </div>
            </div>
          </div>

          {/* Sidebar / Info Section */}
          <div className="lg:col-span-4 space-y-8">
            <AppDemoCard className="space-y-6">
              <h4 className="text-base font-bold uppercase tracking-widest text-[#F1F5F9]">Informações</h4>
              <div className="space-y-6">
                <div className="flex gap-4">
                  <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                    <AlertCircle className="w-5 h-5 text-primary" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-white mb-1">Pagamento via Pix</p>
                    <p className="text-xs text-gray-400 font-medium leading-relaxed">O sistema gera um QR Code dinâmico para você pagar diretamente no app do seu banco. A baixa é realizada manualmente pelo zelador após a confirmação.</p>
                  </div>
                </div>
                
                <div className="flex gap-4">
                  <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-5 h-5 text-primary" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-white mb-1">Manutenção do Axé</p>
                    <p className="text-xs text-gray-400 font-medium leading-relaxed">Sua contribuição é fundamental para o aluguel, luz, água e materiais de ritual da nossa casa.</p>
                  </div>
                </div>
              </div>

              <div className="pt-6 border-t border-white/5">
                <p className="text-[10px] font-black text-gray-600 uppercase tracking-[0.2em] text-center italic">
                  "Quem ajuda o terreiro, ajuda a si mesmo."
                </p>
              </div>
            </AppDemoCard>

            {/* Quick Action */}
            <button
              type="button"
              onClick={() => setActiveTab('store')}
              className={cn(
                filhoPanelClass,
                'group relative flex w-full items-center justify-between overflow-hidden p-5 text-left transition-colors hover:border-primary/25',
              )}
            >
              <div className="relative z-10">
                <p className={filhoKickerClass}>Loja do Axé</p>
                <p className="mt-1 text-sm font-bold text-[#F1F5F9]">Precisa de velas ou guias?</p>
              </div>
              <ArrowRight className="relative z-10 h-5 w-5 text-primary transition-transform group-hover:translate-x-1" />
            </button>
          </div>

        </div>
      </div>

      <PixPaymentModal
        open={pixModalOpen}
        onClose={() => setPixModalOpen(false)}
        loading={loadingPix}
        pixConfig={pixConfig}
        payload={dynamicPixPayload || undefined}
        notice={isAutoPilot ? "⚡ Baixa Automática Ativa: Pagamento identificado sozinho em poucos segundos!" : undefined}
        valor={dynamicPixValor ?? (pendingMensalidade?.valor || valorMensalidadeConfig)}
        descricao="Mensalidade Terreiro"
        txid={dynamicPixTxid || "***"}
        vencimento={(() => {
          const hoje = new Date();
          let venc = setDate(hoje, diaVencimento);
          if (isBefore(venc, hoje)) venc = setDate(addMonths(hoje, 1), diaVencimento);
          return format(venc, "dd/MM/yyyy");
        })()}
      />
    </AppPageShell>
  );
}
