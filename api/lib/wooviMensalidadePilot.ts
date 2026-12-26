import type { SupabaseClient } from "@supabase/supabase-js";
import { monthlyAmountOnDate } from "../../lib/manualFinance.js";
import { brazilFinancialToday } from "../../src/lib/financialOverview.js";
import { normalizePixKey } from "../../src/lib/pixPayload.js";
import { paymentEventKey, recordPaymentEvent } from "./paymentEvents.js";
import { safeErrorMessage } from "./safeError.js";
import {
  hasWooviConfigured,
  resolveWooviPixFeeCents,
  resolveWooviWithdrawFeeCents,
  wooviCreateSplitCharge,
  wooviEnsureSubaccount,
  wooviGetCharge,
  wooviWithdrawSubaccount,
  type WooviChargeInfo,
} from "./wooviClient.js";

export const WOOVI_PILOT_TENANT_ID = "fad75b91-d2eb-4805-b5a3-c19e8a073bed";
const MIN_IMMEDIATE_WITHDRAW_NET_CENTS = 1; // Tarifa de saque (R$ 1,00) fica retida na conta principal no split

export function isWooviMensalidadePilot(tenantId?: string | null): boolean {
  if (!tenantId || !hasWooviConfigured()) return false;
  return String(tenantId).trim().toLowerCase() === WOOVI_PILOT_TENANT_ID.toLowerCase();
}

export type CreateWooviMensalidadePixResult = {
  isPilot: boolean;
  success: boolean;
  txid?: string;
  copyPaste?: string;
  valor?: number;
  descricao?: string;
  error?: string;
};

export async function createWooviMensalidadePix(input: {
  supabaseAdmin: SupabaseClient;
  tenantId: string;
  mensalidadeId: string;
}): Promise<CreateWooviMensalidadePixResult> {
  const { supabaseAdmin, tenantId, mensalidadeId } = input;
  if (!isWooviMensalidadePilot(tenantId)) {
    return {
      isPilot: false,
      success: false,
      error: "Terreiro não habilitado para cobrança automática Woovi.",
    };
  }

  const { data: row, error: fetchErr } = await supabaseAdmin
    .from("financeiro")
    .select("id, tenant_id, valor, status, descricao, data_vencimento, data, filho_id, categoria, tipo, mensalidade_multa")
    .eq("id", mensalidadeId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (fetchErr || !row) {
    return { isPilot: true, success: false, error: "Mensalidade não encontrada." };
  }

  if (
    row.categoria !== "Mensalidade" ||
    row.tipo !== "entrada" ||
    !["pendente", "pending", "atrasado", "overdue"].includes(String(row.status || "").toLowerCase())
  ) {
    return { isPilot: true, success: false, error: "Esta mensalidade não está em aberto." };
  }

  const dueYmd = String(row.data_vencimento || row.data || "").slice(0, 10) || undefined;
  const valor = monthlyAmountOnDate(
    Number(row.valor) || 0,
    dueYmd,
    row.mensalidade_multa as any,
    brazilFinancialToday()
  );
  if (!Number.isFinite(valor) || valor <= 0 || valor > 21474836.47) {
    return { isPilot: true, success: false, error: "Valor de mensalidade inválido." };
  }

  const amountCents = Math.round(valor * 100);
  const pixInFeeCents = resolveWooviPixFeeCents();
  const withdrawFeeCents = resolveWooviWithdrawFeeCents();
  const feeCents = pixInFeeCents + withdrawFeeCents;
  const splitValueCents = amountCents - feeCents;
  if (splitValueCents <= 0) {
    return {
      isPilot: true,
      success: false,
      error: `O valor da mensalidade precisa ser maior que as tarifas Pix (R$ ${(feeCents / 100).toFixed(2).replace(".", ",")}).`,
    };
  }

  const { data: pixCfg } = await supabaseAdmin
    .from("configuracoes_pix")
    .select("chave_pix, tipo_chave, nome_beneficiario")
    .eq("terreiro_id", tenantId)
    .maybeSingle();

  if (!pixCfg?.chave_pix) {
    return {
      isPilot: true,
      success: false,
      error: "Cadastre a chave Pix da casa antes de gerar cobrança automática.",
    };
  }

  let subaccountPixKey: string;
  try {
    subaccountPixKey = normalizePixKey(String(pixCfg.chave_pix), String(pixCfg.tipo_chave || ""));
  } catch (err) {
    return {
      isPilot: true,
      success: false,
      error: err instanceof Error ? err.message : "Chave Pix da casa inválida.",
    };
  }

  // Reutiliza cobrança ativa existente se o valor e a chave da subconta forem os mesmos
  const { data: priorEvents } = await supabaseAdmin
    .from("payment_webhook_events")
    .select("charge_id, amount_cents, payload")
    .eq("provider", "woovi_pix_mensalidade")
    .eq("tenant_id", tenantId)
    .eq("event_type", "charge_created")
    .eq("status", "pending")
    .eq("payload->>mensalidadeId", mensalidadeId)
    .order("occurred_at", { ascending: false })
    .limit(5);

  const reusable = (priorEvents || []).find(
    (ev: any) =>
      Number(ev.amount_cents) === amountCents &&
      String(ev?.payload?.subaccountPixKey || "") === subaccountPixKey &&
      String(ev?.charge_id || "").startsWith("axe-m-")
  );

  if (reusable?.charge_id) {
    try {
      const existing = await wooviGetCharge(String(reusable.charge_id));
      if (existing.paid) {
        await settleWooviMensalidadeAndWithdraw({
          supabaseAdmin,
          txid: existing.correlationID,
          memberEvent: { tenant_id: tenantId, amount_cents: amountCents, payload: reusable.payload },
        });
        return {
          isPilot: true,
          success: false,
          error: "Esta mensalidade já foi paga e confirmada.",
        };
      }
      if (existing.status === "ACTIVE" && existing.brCode) {
        return {
          isPilot: true,
          success: true,
          txid: existing.correlationID,
          copyPaste: existing.brCode,
          valor,
          descricao: String((reusable.payload as any)?.descricao || "Mensalidade"),
        };
      }
    } catch {
      // Se não existir ou expirou na Woovi, segue para emitir uma nova
    }
  }

  let nomeFilho = "Membro";
  if (row.filho_id) {
    const { data: child } = await supabaseAdmin
      .from("filhos_de_santo")
      .select("nome")
      .eq("id", row.filho_id)
      .maybeSingle();
    if (child?.nome) nomeFilho = child.nome;
  }

  try {
    const subaccountName = `${String(pixCfg.nome_beneficiario || "Zelador").trim()} (${tenantId.slice(0, 8)})`;
    const sub = await wooviEnsureSubaccount({
      name: subaccountName,
      pixKey: subaccountPixKey,
    });
    if (!sub.ok) {
      return { isPilot: true, success: false, error: sub.error };
    }

    const correlationID = `axe-m-${mensalidadeId.replace(/-/g, "").slice(0, 12)}-${Date.now()}`;
    const descricao = `Mensalidade - ${nomeFilho}`.slice(0, 140);

    const charge = await wooviCreateSplitCharge({
      correlationID,
      valueCents: amountCents,
      comment: descricao,
      subaccountPixKey: sub.pixKey,
      splitValueCents,
    });

    const recorded = await recordPaymentEvent(supabaseAdmin, {
      provider: "woovi_pix_mensalidade",
      externalId: paymentEventKey([correlationID, "created"]),
      tenantId,
      eventType: "charge_created",
      status: "pending",
      paymentMethod: "pix",
      amountCents,
      chargeId: correlationID,
      message: `Cobrança Woovi Split gerada para ${nomeFilho}`,
      metadata: {
        mensalidadeId,
        filhoId: row.filho_id,
        valor,
        descricao,
        tenantId,
        subaccountPixKey: sub.pixKey,
        splitValueCents,
        pixInFeeCents,
        withdrawFeeCents,
        feeCents,
      },
    });

    if (!recorded.recorded) {
      return {
        isPilot: true,
        success: false,
        error: "Não foi possível registrar a cobrança. Tente novamente.",
      };
    }

    return {
      isPilot: true,
      success: true,
      txid: correlationID,
      copyPaste: charge.brCode,
      valor,
      descricao,
    };
  } catch (err: any) {
    console.error("[WOOVI PILOT] Erro ao gerar cobrança Pix com split:", err?.message || err);
    return {
      isPilot: true,
      success: false,
      error: safeErrorMessage(err, "Falha ao gerar Pix com repasse na Woovi."),
    };
  }
}

export async function checkWooviMensalidadePixStatus(
  supabaseAdmin: SupabaseClient,
  tenantId: string,
  txid: string
): Promise<{ paid: boolean; status: string; error?: string }> {
  if (!isWooviMensalidadePilot(tenantId)) {
    return { paid: false, status: "unauthorized", error: "Terreiro não piloto" };
  }

  const { data: event } = await supabaseAdmin
    .from("payment_webhook_events")
    .select("*")
    .eq("provider", "woovi_pix_mensalidade")
    .eq("tenant_id", tenantId)
    .eq("charge_id", txid)
    .order("occurred_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (event && String(event.status).toLowerCase() === "paid") {
    let mensalidadeId = String((event.payload as any)?.mensalidadeId || "").trim();
    if (!mensalidadeId) {
      const { data: baseEvent } = await supabaseAdmin
        .from("payment_webhook_events")
        .select("payload")
        .eq("provider", "woovi_pix_mensalidade")
        .eq("tenant_id", tenantId)
        .eq("charge_id", txid)
        .in("event_type", ["payment_confirmed", "charge_created"])
        .order("occurred_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      mensalidadeId = String((baseEvent?.payload as any)?.mensalidadeId || "").trim();
    }
    const { data: debt, error: debtError } = await supabaseAdmin
      .from("financeiro")
      .select("status")
      .eq("id", mensalidadeId)
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (debtError || !debt) return { paid: false, status: "verification_pending" };
    if (debt.status === "cancelado") return { paid: false, status: "cancelled" };
    if (debt.status !== "pago") return { paid: false, status: "verification_pending" };
    return { paid: true, status: "paid" };
  }

  try {
    const charge = await wooviGetCharge(txid);
    if (charge.paid) {
      const { data: createdEvent } = await supabaseAdmin
        .from("payment_webhook_events")
        .select("*")
        .eq("provider", "woovi_pix_mensalidade")
        .eq("tenant_id", tenantId)
        .eq("charge_id", txid)
        .eq("event_type", "charge_created")
        .order("occurred_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!createdEvent) return { paid: false, status: "not_found" };

      const settlement = await settleWooviMensalidadeAndWithdraw({
        supabaseAdmin,
        txid,
        memberEvent: createdEvent,
        verifiedCharge: charge,
      });
      if (!settlement.success) {
        return { paid: false, status: "verification_pending", error: settlement.error };
      }
      return { paid: true, status: "paid" };
    }
    if (charge.expired) {
      return { paid: false, status: "expired" };
    }
  } catch (err: any) {
    console.warn(`[WOOVI PILOT] Falha ao consultar txid=${txid}:`, err?.message || err);
  }

  return { paid: false, status: event?.status || "pending" };
}

export async function settleWooviMensalidadeAndWithdraw(params: {
  supabaseAdmin: SupabaseClient;
  txid: string;
  memberEvent: any;
  verifiedCharge?: WooviChargeInfo;
  notifyFn?: (sb: SupabaseClient, args: any) => Promise<void>;
}): Promise<{ success: boolean; error?: string }> {
  const { supabaseAdmin, txid, memberEvent, notifyFn } = params;
  const tenantId = String(memberEvent?.tenant_id || "").trim();
  if (!isWooviMensalidadePilot(tenantId)) {
    return { success: false, error: "unauthorized_tenant" };
  }

  try {
    // Nunca confia no payload cru do webhook: sempre consulta diretamente na API Woovi
    const charge = params.verifiedCharge || (await wooviGetCharge(txid));
    if (!charge.paid) return { success: false, error: "bank_unconfirmed" };
    if (
      !Number.isInteger(charge.valueCents) ||
      charge.valueCents <= 0 ||
      charge.valueCents !== Number(memberEvent.amount_cents) ||
      !charge.endToEndId ||
      !charge.paidAt
    ) {
      return { success: false, error: "bank_transfer_invalid" };
    }

    const valorReais = Number((charge.valueCents / 100).toFixed(2));
    const { data, error } = await supabaseAdmin.rpc("confirmar_mensalidade_woovi", {
      p_tenant: tenantId,
      p_txid: txid,
      p_valor: valorReais,
      p_pago_em: charge.paidAt,
      p_e2e: charge.endToEndId.slice(0, 80),
    });

    if (error || !data?.id) {
      console.error("[WOOVI PILOT] RPC confirmar_mensalidade_woovi erro:", error);
      return { success: false, error: error?.code || "settlement_unconfirmed" };
    }

    // Saque automático imediato da subconta para a chave Pix do zelador (idempotente por txid)
    const subaccountPixKey = String(memberEvent?.payload?.subaccountPixKey || "").trim();
    const splitValueCents = Number(memberEvent?.payload?.splitValueCents || 0);
    if (subaccountPixKey && splitValueCents >= MIN_IMMEDIATE_WITHDRAW_NET_CENTS) {
      const { data: priorPayout } = await supabaseAdmin
        .from("payment_webhook_events")
        .select("id, status")
        .eq("provider", "woovi_pix_mensalidade")
        .eq("external_id", paymentEventKey([txid, "payout"]))
        .maybeSingle();

      if (!priorPayout || priorPayout.status !== "paid") {
        const withdraw = await wooviWithdrawSubaccount(subaccountPixKey);
        await recordPaymentEvent(supabaseAdmin, {
          provider: "woovi_pix_mensalidade",
          externalId: paymentEventKey([txid, "payout"]),
          tenantId,
          eventType: withdraw.ok ? "payout_sent" : "payout_failed",
          status: withdraw.ok ? "paid" : "failed",
          paymentMethod: "pix",
          amountCents: withdraw.amountCents || splitValueCents,
          chargeId: txid,
          errorCode: withdraw.ok ? undefined : "withdraw_failed",
          message: withdraw.ok
            ? `Saque automático enviado para a chave Pix ${subaccountPixKey}.`
            : withdraw.error || "Falha no saque automático da subconta.",
          metadata: {
            mensalidadeId: data.id,
            subaccountPixKey,
            splitValueCents,
            withdrawStatus: withdraw.status,
          },
        });
      }
    }

    if (!data.replayed && notifyFn && data.filhoId) {
      try {
        await notifyFn(supabaseAdmin, {
          tenantId,
          zeladorId: tenantId,
          filhoId: data.filhoId,
          valor: data.valor,
          competencia: data.competencia,
        });
      } catch {
        console.warn("[WOOVI PILOT] Confirmação salva; aviso não enviado.");
      }
    }

    return { success: true };
  } catch (err: any) {
    console.error("[WOOVI PILOT] Erro na baixa automática:", err?.message || err);
    return { success: false, error: "bank_verification_failed" };
  }
}
