import type { Express, Request, Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAuthOrRespond } from "./requireAuth.js";
import { safeErrorMessage } from "./safeError.js";
import { canAccessEfiMonthlyCharge } from './efiMensalidadeAccess.js';
import { validatedPixConfig } from './pixConfigValidation.js';
import { webhookRateLimit } from "./rateLimit.js";
import { secureCompare } from "./secureCompare.js";
import { resolveWooviWebhookSecret } from "./wooviClient.js";
import {
  isWooviMensalidadePilot,
  createWooviMensalidadePix,
  checkWooviMensalidadePixStatus,
  settleWooviMensalidadeAndWithdraw,
} from "./wooviMensalidadePilot.js";
import {
  isEfiMensalidadePilot,
  createDynamicMensalidadePix,
  checkMensalidadePixStatus,
  EFI_PILOT_TENANT_ID,
  EFI_MONTHLY_NEW_CHARGES_ENABLED,
} from "./efiMensalidadePilot.js";

type Deps = {
  supabaseAdmin: SupabaseClient;
  resolveLeaderId?: (id: string) => Promise<string>;
};

export function registerEfiMensalidadeRoutes(app: Express, deps: Deps): void {
  const { supabaseAdmin } = deps;

  /**
   * POST /api/v1/financial/mensalidade/dynamic-pix
   * Gera cobrança Pix com txid único na Efí Bank (restrito ao terreiro piloto vendasmercadolivrev1@gmail.com).
   */
  app.post("/api/v1/financial/mensalidade/dynamic-pix", async (req: Request, res: Response) => {
    try {
      const user = await requireAuthOrRespond(supabaseAdmin, req, res);
      if (!user) return;

      const { tenant_id, mensalidade_id, filho_id } = req.body || {};
      const tenantId = String(tenant_id || "").trim();
      const mensalidadeId = String(mensalidade_id || "").trim();

      if (!tenantId || !mensalidadeId) {
        return res.status(400).json({
          success: false,
          error: "tenant_id e mensalidade_id são obrigatórios.",
        });
      }

      if (isWooviMensalidadePilot(tenantId)) {
        if (!await canAccessEfiMonthlyCharge(supabaseAdmin, user, tenantId, mensalidadeId, req.body?.userRole === 'admin')) {
          return res.status(403).json({ error: 'Acesso negado à mensalidade.' });
        }
        const result = await createWooviMensalidadePix({
          supabaseAdmin,
          tenantId,
          mensalidadeId,
        });
        return res.json(result);
      }

      // Trava estrita de isolamento: se não for o terreiro piloto, recusa com aviso
      if (!isEfiMensalidadePilot(tenantId)) {
        return res.json({
          isPilot: false,
          success: false,
          message: "Terreiro em modo padrão (Pix estático).",
        });
      }

      if (!EFI_MONTHLY_NEW_CHARGES_ENABLED) return res.json({isPilot:false,success:false,paused:true,message:'Cobranças automáticas pausadas. Utilize o Pix da casa.'});
      if (!await canAccessEfiMonthlyCharge(supabaseAdmin,user,tenantId,mensalidadeId,req.body?.userRole === 'admin')) {
        return res.status(403).json({error:'Acesso negado à mensalidade.'});
      }
      // The beneficiary/member identity comes from the debt, never from caller input.
      const result = await createDynamicMensalidadePix({
        supabaseAdmin,
        tenantId,
        mensalidadeId,
      });

      return res.json(result);
    } catch (err: any) {
      console.error("[EFI DYNAMIC PIX ROUTE]:", err?.message || err);
      return res.status(500).json({
        success: false,
        error: safeErrorMessage(err, "Erro ao gerar Pix dinâmico de mensalidade."),
      });
    }
  });

  /**
   * GET /api/v1/financial/mensalidade/dynamic-pix-status
   * Consulta status de pagamento em tempo real para dar feedback imediato na tela do membro.
   */
  app.get("/api/v1/financial/mensalidade/dynamic-pix-status", async (req: Request, res: Response) => {
    try {
      const user = await requireAuthOrRespond(supabaseAdmin, req, res);
      if (!user) return;

      const tenantId = String(req.query.tenantId || req.query.tenant_id || "").trim();
      const txid = String(req.query.txid || "").trim();

      if (!tenantId || !txid) {
        return res.status(400).json({ error: "tenantId e txid obrigatórios" });
      }

      if (!isEfiMensalidadePilot(tenantId) && !isWooviMensalidadePilot(tenantId)) {
        return res.status(403).json({ error: "Piloto indisponível para este terreiro" });
      }

      if (isWooviMensalidadePilot(tenantId) && txid.startsWith("axe-m-")) {
        const { data: wEvent, error: wEventError } = await supabaseAdmin
          .from("payment_webhook_events")
          .select("payload")
          .eq("provider", "woovi_pix_mensalidade")
          .eq("tenant_id", tenantId)
          .eq("charge_id", txid)
          .order("occurred_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (wEventError) throw wEventError;
        const wDebtId = String(wEvent?.payload?.mensalidadeId || "");
        if (!wDebtId || !await canAccessEfiMonthlyCharge(supabaseAdmin, user, tenantId, wDebtId, req.query.userRole === 'admin')) {
          return res.status(403).json({ error: 'Acesso negado à cobrança.' });
        }
        const status = await checkWooviMensalidadePixStatus(supabaseAdmin, tenantId, txid);
        return res.json(status);
      }

      const {data:event,error:eventError} = await supabaseAdmin.from('payment_webhook_events')
        .select('payload').eq('provider','efi_pix_mensalidade').eq('tenant_id',tenantId)
        .eq('charge_id',txid).order('occurred_at',{ascending:false}).limit(1).maybeSingle();
      if (eventError) throw eventError;
      const debtId = String(event?.payload?.mensalidadeId || '');
      if (!debtId || !await canAccessEfiMonthlyCharge(supabaseAdmin,user,tenantId,debtId,req.query.userRole === 'admin')) {
        return res.status(403).json({error:'Acesso negado à cobrança.'});
      }
      const status = await checkMensalidadePixStatus(supabaseAdmin, tenantId, txid);
      return res.json(status);
    } catch (err: any) {
      console.error("[EFI DYNAMIC PIX STATUS ROUTE]:", err?.message || err);
      return res.status(500).json({
        error: safeErrorMessage(err, "Erro ao verificar status do pagamento."),
      });
    }
  });

  /**
   * GET /api/v1/financial/mensalidade/auto-config
   * Busca as configurações de cobrança automática e subconta do zelador (Piloto isolado).
   */
  app.get("/api/v1/financial/mensalidade/auto-config", async (req: Request, res: Response) => {
    try {
      const user = await requireAuthOrRespond(supabaseAdmin, req, res);
      if (!user) return;

      const tenantId = String(req.query.tenantId || req.query.tenant_id || "").trim();
      if (!tenantId) return res.status(400).json({ error: "tenantId obrigatório" });

      if (!isEfiMensalidadePilot(tenantId)) {
        return res.json({ isPilot: false, active: false });
      }

      // Busca configuração salva no histórico de eventos de pagamento
      if (user.id !== EFI_PILOT_TENANT_ID) {
        return res.status(403).json({ error: "Apenas o titular pode consultar os dados de recebimento." });
      }
      const { data: event } = await supabaseAdmin
        .from("payment_webhook_events")
        .select("payload, status, occurred_at")
        .eq("provider", "efi_subconta_config")
        .eq("tenant_id", tenantId)
        .order("occurred_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      const config = (event?.payload || {}) as Record<string, any>;
      return res.json({
        isPilot: true,
        active: event?.status === "active" || Boolean(config.chave_pix),
        nome_completo: config.nome_completo || "",
        documento: config.documento || "",
        data_nascimento: config.data_nascimento || "",
        celular: config.celular || "",
        chave_pix: config.chave_pix || "",
        tipo_chave: config.tipo_chave || "cpf",
      });
    } catch (err: any) {
      console.error("[EFI AUTO CONFIG GET]:", err?.message || err);
      return res.status(500).json({
        error: safeErrorMessage(err, "Erro ao buscar configuração do piloto."),
      });
    }
  });

  /**
   * POST /api/v1/financial/mensalidade/auto-config
   * Salva os dados do zelador e ativa a cobrança automática no piloto (Piloto isolado).
   */
  app.post("/api/v1/financial/mensalidade/auto-config", async (req: Request, res: Response) => {
    try {
      const user = await requireAuthOrRespond(supabaseAdmin, req, res);
      if (!user) return;

      const {
        tenant_id,
        nome_completo,
        documento,
        data_nascimento,
        celular,
        chave_pix,
        tipo_chave,
      } = req.body || {};

      const tenantId = String(tenant_id || "").trim();
      if (!tenantId) return res.status(400).json({ error: "tenant_id obrigatório" });

      if (!isEfiMensalidadePilot(tenantId)) {
        return res.status(403).json({ error: "Funcionalidade restrita ao terreiro piloto." });
      }

      if (user.id !== EFI_PILOT_TENANT_ID) {
        return res.status(403).json({ error: "Apenas o titular pode configurar os dados de recebimento." });
      }
      if (!EFI_MONTHLY_NEW_CHARGES_ENABLED) return res.status(409).json({paused:true,error:'A ativação de novas cobranças automáticas está pausada.'});
      if (!nome_completo?.trim()) {
        return res.status(400).json({ error: "Nome completo é obrigatório." });
      }
      if (!documento?.trim()) {
        return res.status(400).json({ error: "CPF ou CNPJ é obrigatório." });
      }
      if (!chave_pix?.trim()) {
        return res.status(400).json({ error: "Chave Pix para repasse é obrigatória." });
      }

      let checked: Record<string, unknown>;
      try { checked = validatedPixConfig({chave_pix,tipo_chave,nome_beneficiario:nome_completo}); }
      catch (error) { return res.status(400).json({error:(error as Error).message}); }
      const payload = {
        nome_completo: String(nome_completo).trim(),
        documento: String(documento).replace(/\D/g, ""),
        data_nascimento: String(data_nascimento || "").trim(),
        celular: String(celular || "").replace(/\D/g, ""),
        chave_pix: String(checked.chave_pix),
        tipo_chave: String(tipo_chave || "cpf").trim().toLowerCase(),
        ativado_em: new Date().toISOString(),
      };

      // Registra ativação na tabela payment_webhook_events
      await supabaseAdmin.from("payment_webhook_events").insert([
        {
          provider: "efi_subconta_config",
          external_id: `subconta:${tenantId}:${Date.now()}`,
          tenant_id: tenantId,
          event_type: "subconta_activated",
          status: "active",
          payment_method: "pix",
          message: `Cobrança e baixa automática ativada para o zelador ${payload.nome_completo}`,
          payload,
        },
      ]);

      // Sincroniza também a tabela padrão de configuracoes_pix do terreiro
      const { data: existingPix } = await supabaseAdmin
        .from("configuracoes_pix")
        .select("id")
        .eq("terreiro_id", tenantId)
        .maybeSingle();

      if (existingPix) {
        await supabaseAdmin
          .from("configuracoes_pix")
          .update({
            chave_pix: payload.chave_pix,
            tipo_chave: payload.tipo_chave,
            nome_beneficiario: payload.nome_completo,
            mensalidade_ativa: true,
          })
          .eq("id", existingPix.id);
      }

      return res.json({
        success: true,
        message: "Cobrança automática com baixa instantânea ativada com sucesso!",
      });
    } catch (err: any) {
      console.error("[EFI AUTO CONFIG POST]:", err?.message || err);
      return res.status(500).json({
        error: safeErrorMessage(err, "Erro ao salvar e ativar cobrança automática."),
      });
    }
  });

  /**
   * POST /api/webhooks/woovi
   * Webhook oficial da Woovi para baixa automática e saque imediato do piloto.
   */
  app.post("/api/webhooks/woovi", webhookRateLimit, async (req: Request, res: Response) => {
    try {
      const expectedSecret = resolveWooviWebhookSecret();
      const suppliedSecret = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
      if (!expectedSecret || !suppliedSecret || !secureCompare(suppliedSecret, expectedSecret)) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const body = req.body || {};
      const eventName = String(body.event || body.evento || "").trim();
      const charge = body.charge || {};
      const txid = String(charge.correlationID || "").trim();

      if (!txid || eventName === "teste_webhook") {
        return res.status(200).json({ ok: true });
      }

      if (eventName === "OPENPIX:CHARGE_COMPLETED" || String(charge.status || "").toUpperCase() === "COMPLETED") {
        const { data: memberEvent } = await supabaseAdmin
          .from("payment_webhook_events")
          .select("*")
          .eq("provider", "woovi_pix_mensalidade")
          .eq("event_type", "charge_created")
          .eq("charge_id", txid)
          .order("occurred_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (memberEvent && isWooviMensalidadePilot(memberEvent.tenant_id)) {
          const settlement = await settleWooviMensalidadeAndWithdraw({
            supabaseAdmin,
            txid,
            memberEvent,
          });
          if (!settlement.success) {
            return res.status(503).json({ error: "Confirmação bancária pendente de conciliação." });
          }
        }
      }

      return res.status(200).json({ ok: true });
    } catch (err: any) {
      console.error("[WOOVI WEBHOOK]:", err?.message || err);
      return res.status(500).json({ error: safeErrorMessage(err, "Erro no webhook Woovi.") });
    }
  });
}
