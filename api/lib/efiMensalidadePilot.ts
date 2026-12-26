import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveEfiPixEnv, efiPixCreateImmediateCharge, efiPixGetCob } from "./efiPixApi.js";
import { recordPaymentEvent, paymentEventKey } from "./paymentEvents.js";
import { safeErrorMessage } from "./safeError.js";

/**
 * ID do terreiro piloto isolado para recebimento automático de mensalidade via Efí.
 * Conta: vendasmercadolivrev1@gmail.com
 */
export const EFI_PILOT_TENANT_ID = "fad75b91-d2eb-4805-b5a3-c19e8a073bed";
export const EFI_PILOT_EMAIL = "vendasmercadolivrev1@gmail.com";
// Paused by the owner. Existing charges still reconcile through the bank-verified path.
export const EFI_MONTHLY_NEW_CHARGES_ENABLED = false;

export function isEfiMensalidadePilot(tenantId?: string | null): boolean {
  if (!tenantId) return false;
  return String(tenantId).trim().toLowerCase() === EFI_PILOT_TENANT_ID.toLowerCase();
}

export type CreateDynamicMensalidadePixInput = {
  supabaseAdmin: SupabaseClient;
  tenantId: string;
  mensalidadeId: string;
  filhoId?: string | null;
  payerName?: string;
  payerCpf?: string;
};

export type CreateDynamicMensalidadePixResult = {
  isPilot: boolean;
  success: boolean;
  txid?: string;
  copyPaste?: string;
  valor?: number;
  descricao?: string;
  error?: string;
  certMissing?: boolean;
};

/**
 * Gera uma cobrança Pix dinâmica com txid único na Efí Bank para uma mensalidade de membro.
 * Fica 100% restrito ao terreiro piloto.
 */
export async function createDynamicMensalidadePix(
  input: CreateDynamicMensalidadePixInput
): Promise<CreateDynamicMensalidadePixResult> {
  const { supabaseAdmin, tenantId, mensalidadeId, filhoId, payerName, payerCpf } = input;

  if (!isEfiMensalidadePilot(tenantId)) {
    return { isPilot: false, success: false, error: "Terreiro não habilitado para o piloto de cobrança automática." };
  }
  if (!EFI_MONTHLY_NEW_CHARGES_ENABLED) return {isPilot:false,success:false,error:'Cobranças automáticas pausadas. Utilize o Pix da casa.'};

  // Busca dados da mensalidade pendente
  const { data: row, error: fetchErr } = await supabaseAdmin
    .from("financeiro")
    .select("id, tenant_id, valor, status, descricao, data_vencimento, data, filho_id, categoria, tipo")
    .eq("id", mensalidadeId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (fetchErr || !row) {
    return { isPilot: true, success: false, error: "Mensalidade não encontrada." };
  }

  if (row.categoria !== 'Mensalidade' || row.tipo !== 'entrada' || !['pendente','atrasado'].includes(String(row.status || '').toLowerCase())) {
    return { isPilot: true, success: false, error: "Esta mensalidade não está em aberto." };
  }

  const valor = Number(row.valor) || 0;
  if (!Number.isFinite(valor) || valor <= 0 || valor > 21474836.47) {
    return { isPilot: true, success: false, error: "Valor de mensalidade inválido." };
  }

  // Busca nome do filho caso não fornecido
  let nomeFilho = payerName || "Membro";
  const resolvedFilhoId = row.filho_id;
  if (resolvedFilhoId && (!payerName || payerName === "Membro")) {
    const { data: child } = await supabaseAdmin
      .from("filhos_de_santo")
      .select("nome")
      .eq("id", resolvedFilhoId)
      .maybeSingle();
    if (child?.nome) nomeFilho = child.nome;
  }

  const env = resolveEfiPixEnv();
  if (!env) {
    console.warn("[EFI PILOT] Certificado ou credenciais Efí Pix não configurados no ambiente local/servidor.");
    return {
      isPilot: true,
      success: false,
      certMissing: true,
      error: "Certificado Efí Pix (.p12) pendente de configuração no servidor.",
    };
  }

  try {
    const amountCents = Math.round(valor * 100);
    const descricao = `Mensalidade - ${nomeFilho}`.slice(0, 140);

    const charge = await efiPixCreateImmediateCharge(env, {
      tenantId,
      amountCents,
      payerName: nomeFilho,
      payerCpf: payerCpf,
      description: descricao,
      expirationSeconds: 86400 * 3, // 3 dias de validade
    });

    const txid = charge.txid;
    const copyPaste = charge.copyPaste;

    // Registra o evento de cobrança pendente para auditoria e conferência no webhook
    const recorded = await recordPaymentEvent(supabaseAdmin, {
      provider: "efi_pix_mensalidade",
      externalId: paymentEventKey([txid, "mensalidade", mensalidadeId]),
      tenantId,
      eventType: "charge_created",
      status: "pending",
      paymentMethod: "pix",
      amountCents,
      chargeId: txid,
      message: `Cobrança Pix de mensalidade gerada para ${nomeFilho}`,
      metadata: {
        mensalidadeId,
        filhoId: resolvedFilhoId,
        valor,
        descricao,
        tenantId,
      },
    });

    if (!recorded.recorded) return {isPilot:true,success:false,error:'Não foi possível registrar a cobrança. Confira a conciliação antes de tentar novamente.'};

    return {
      isPilot: true,
      success: true,
      txid,
      copyPaste,
      valor,
      descricao,
    };
  } catch (err: any) {
    console.error("[EFI PILOT] Erro ao criar cobrança Pix na Efí:", err?.message || err);
    return {
      isPilot: true,
      success: false,
      error: safeErrorMessage(err, "Falha ao gerar Pix dinâmico na Efí Bank."),
    };
  }
}

/**
 * Consulta se uma cobrança de mensalidade já foi liquidada (para polling do modal do membro).
 */
export async function checkMensalidadePixStatus(
  supabaseAdmin: SupabaseClient,
  tenantId: string,
  txid: string
): Promise<{ paid: boolean; status: string; error?: string }> {
  if (!isEfiMensalidadePilot(tenantId)) {
    return { paid: false, status: "unauthorized", error: "Terreiro não piloto" };
  }

  // Verifica se o evento já foi marcado como pago no banco
  const { data: event } = await supabaseAdmin
    .from("payment_webhook_events")
    .select("status, payload")
    .eq("provider", "efi_pix_mensalidade")
    .eq("tenant_id", tenantId)
    .eq("charge_id", txid)
    .order("occurred_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (event && String(event.status).toLowerCase() === "paid") {
    const {data:debt,error:debtError} = await supabaseAdmin.from('financeiro').select('status').eq('id',String((event.payload as any)?.mensalidadeId || '')).eq('tenant_id',tenantId).maybeSingle();
    if (debtError || !debt) return {paid:false,status:'verification_pending'};
    if (debt.status === 'cancelado') return {paid:false,status:'cancelled'};
    if (debt.status !== 'pago') return {paid:false,status:'verification_pending'};
    return { paid: true, status: "paid" };
  }

  // Se o webhook ainda não bateu mas o usuário está esperando, consulta a API Efí diretamente como fallback
  const env = resolveEfiPixEnv();
  if (env) {
    try {
      const cob = await efiPixGetCob(env, txid);
      if (cob.paid) {
        // Busca o evento original de criação da cobrança para obter mensalidadeId e dados do filho
        const { data: memberEvent } = await supabaseAdmin
          .from("payment_webhook_events")
          .select("*")
          .eq("provider", "efi_pix_mensalidade")
          .eq("tenant_id", tenantId)
          .eq("charge_id", txid)
          .order("occurred_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (!memberEvent) return {paid:false,status:"not_found"};
        if (memberEvent.status !== "paid") {
          console.log(`[EFI PILOT STATUS CHECK] Pagamento detectado via polling para txid=${txid}. Executando baixa automática imediata!`);
          const settlement = await processarBaixaAutomaticaMensalidade({
            supabaseAdmin,
            txid,
            pixItem: (cob.raw as any)?.pix?.[0] || { valor: (cob.raw as any)?.valor?.original },
            memberEvent,
          });
          if (!settlement.success) return {paid:false,status:"verification_pending",error:settlement.error};
        }
        return { paid: true, status: "paid" };
      }
    } catch (e: any) {
      console.warn(`[EFI PILOT] Falha transitória ao consultar Efí para txid=${txid}:`, e?.message || e);
    }
  }

  return { paid: false, status: event?.status || "pending" };
}

/**
 * Processa a baixa automática no financeiro quando o webhook da Efí confirma o Pix da mensalidade.
 */
export async function processarBaixaAutomaticaMensalidade(params: {
  supabaseAdmin: SupabaseClient;
  txid: string;
  pixItem?: Record<string, unknown>;
  memberEvent: any;
  notifyFn?: (sb: SupabaseClient, args: any) => Promise<void>;
  verifyBank?: (txid:string) => ReturnType<typeof efiPixGetCob>;
}): Promise<{ success: boolean; error?: string }> {
  const {supabaseAdmin,txid,memberEvent,notifyFn} = params;
  const tenantId = memberEvent?.tenant_id;
  if (!isEfiMensalidadePilot(tenantId)) return {success:false,error:'unauthorized_tenant'};
  // A webhook is only a signal. Never use its body as proof of a bank transfer.
  try {
    const env = resolveEfiPixEnv();
    if (!params.verifyBank && !env) return {success:false,error:'bank_unavailable'};
    const cob = await (params.verifyBank ? params.verifyBank(txid) : efiPixGetCob(env!,txid));
    if (!cob.paid) return {success:false,error:'bank_unconfirmed'};
    const raw = cob.raw as any;
    const transfers = Array.isArray(raw?.pix) ? raw.pix : [];
    if (raw?.txid !== txid || transfers.length !== 1) return {success:false,error:'bank_transfer_invalid'};
    const transfer = transfers[0];
    const value = Number(transfer?.valor);
    if (!Number.isFinite(value) || value <= 0 || value !== Number(raw?.valor?.original)
      || !transfer?.endToEndId || !transfer?.horario) return {success:false,error:'bank_transfer_invalid'};
    const {data,error} = await supabaseAdmin.rpc('confirmar_mensalidade_efi',{
      p_tenant:tenantId,p_txid:txid,p_valor:value,p_pago_em:transfer.horario,p_e2e:transfer.endToEndId,
    });
    if (error || !data?.id) return {success:false,error:error?.code || 'settlement_unconfirmed'};
    if (!data.replayed && notifyFn && data.filhoId) {
      try { await notifyFn(supabaseAdmin,{tenantId,zeladorId:tenantId,filhoId:data.filhoId,valor:data.valor,competencia:data.competencia}); }
      catch { console.warn('[EFI PILOT] Confirmação salva; aviso não enviado.'); }
    }
    return {success:true};
  } catch { return {success:false,error:'bank_verification_failed'}; }
}
