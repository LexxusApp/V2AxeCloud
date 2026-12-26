import type { SupabaseClient } from "@supabase/supabase-js";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  applyTrackedWhatsAppStatus,
  type WhatsAppDeliveryStatus,
} from "./whatsappDeliveryTracking.js";

/** Verify Token do painel Meta (GET hub.challenge). */
export function resolveMetaWebhookVerifyToken(): string {
  return String(
    process.env.WA_BUSINESS_TOKEN_WEBHOOK ||
      process.env.WA_META_WEBHOOK_VERIFY_TOKEN ||
      process.env.WHATSAPP_WEBHOOK_SECRET ||
      ""
  ).trim();
}

export function resolveMetaAppSecret(): string {
  return String(process.env.WA_META_APP_SECRET || process.env.META_APP_SECRET || "").trim();
}

export function isMetaCloudWebhookPayload(body: unknown): boolean {
  return Boolean(
    body &&
      typeof body === "object" &&
      (body as { object?: string }).object === "whatsapp_business_account"
  );
}

/** Responde o desafio de assinatura do webhook Meta (GET). */
export function handleMetaWebhookChallenge(query: Record<string, unknown>): {
  ok: boolean;
  challenge?: string;
  status: number;
} {
  const mode = String(query["hub.mode"] || query.hub_mode || "").trim();
  const token = String(query["hub.verify_token"] || query.hub_verify_token || "").trim();
  const challenge = String(query["hub.challenge"] || query.hub_challenge || "").trim();
  const expected = resolveMetaWebhookVerifyToken();
  if (mode !== "subscribe" || !expected || !token || token !== expected || !challenge) {
    return { ok: false, status: 403 };
  }
  return { ok: true, challenge, status: 200 };
}

/** Valida X-Hub-Signature-256; falha fechada sem segredo ou corpo bruto. */
export function verifyMetaWebhookSignature(
  rawBody: string | Buffer | undefined,
  signatureHeader: string | string[] | undefined
): boolean {
  const secret = resolveMetaAppSecret();
  if (!secret) return false;
  const header = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
  const provided = String(header || "").trim();
  if (!provided.startsWith("sha256=")) return false;
  const raw = typeof rawBody === "string" ? rawBody : rawBody ? rawBody.toString("utf8") : "";
  if (!raw) return false;
  const expected =
    "sha256=" + createHmac("sha256", secret).update(raw, "utf8").digest("hex");
  try {
    const a = Buffer.from(expected);
    const b = Buffer.from(provided);
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

type MetaStatusEvent = {
  id: string;
  status: string;
  errors?: Array<{ code?: number; title?: string; message?: string; error_data?: { details?: string } }>;
};

function mapMetaStatus(status: string): string {
  const s = String(status || "").toLowerCase();
  if (s === "delivered") return "delivered";
  if (s === "read") return "read";
  if (s === "failed") return "failed";
  if (s === "deleted") return "failed";
  if (s === "sent") return "sent";
  return s || "sent";
}

function formatMetaStatusError(errors: MetaStatusEvent["errors"]): string {
  if (!errors?.length) return "";
  return errors
    .map((e) => {
      const code = e.code != null ? `#${e.code}` : "";
      const title = String(e.title || e.message || "").trim();
      const details = String(e.error_data?.details || "").trim();
      return [code, title, details].filter(Boolean).join(" — ");
    })
    .filter(Boolean)
    .join("; ");
}

export function extractMetaStatusEvents(body: unknown): MetaStatusEvent[] {
  const out: MetaStatusEvent[] = [];
  if (!isMetaCloudWebhookPayload(body)) return out;
  const entries = (body as { entry?: unknown[] }).entry;
  if (!Array.isArray(entries)) return out;
  for (const entry of entries) {
    const changes = entry && typeof entry === "object" ? (entry as { changes?: unknown[] }).changes : undefined;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const value =
        change && typeof change === "object" ? (change as { value?: { statuses?: unknown[] } }).value : undefined;
      const statuses = value?.statuses;
      if (!Array.isArray(statuses)) continue;
      for (const st of statuses) {
        if (!st || typeof st !== "object") continue;
        const id = String((st as MetaStatusEvent).id || "").trim();
        const status = String((st as MetaStatusEvent).status || "").trim();
        if (!id || !status) continue;
        out.push({
          id,
          status,
          errors: Array.isArray((st as MetaStatusEvent).errors) ? (st as MetaStatusEvent).errors : undefined,
        });
      }
    }
  }
  return out;
}

/** Atualiza whatsapp_logs a partir de statuses do webhook Meta Cloud. */
export async function applyMetaCloudStatusUpdates(
  sb: SupabaseClient,
  body: unknown
): Promise<number> {
  const events = extractMetaStatusEvents(body);
  let updated = 0;
  for (const event of events) {
    const mapped = mapMetaStatus(event.status);
    const errText = formatMetaStatusError(event.errors);
    const patch: { status: string; mensagem?: string } = { status: mapped };

    await applyTrackedWhatsAppStatus(
      sb,
      event.id,
      mapped as WhatsAppDeliveryStatus,
      {
        metaStatus: event.status,
        errorCode: event.errors?.[0]?.code != null ? String(event.errors[0].code) : null,
        errorMessage: errText || null,
      },
    );

    if (mapped === "failed") {
      let logRow = (
        await sb
          .from("whatsapp_logs")
          .select("id, tenant_id, filho_id, tipo, telefone, mensagem")
          .eq("external_id", event.id)
          .maybeSingle()
      ).data;

      // Se a mensagem foi originada via admin/deliveries e não tem espelho em whatsapp_logs
      let deliveryPhone = "";
      let deliveryTenantId: string | null = null;
      let deliveryTipo = "";
      let deliveryMessage = "";
      let deliveryName: string | null = null;

      if (logRow) {
        if (errText) {
          const prev = String(logRow.mensagem || "").trim();
          const marker = `[meta:falha ${errText}]`;
          if (!prev.includes(marker)) {
            patch.mensagem = prev ? `${prev}\n\n${marker}` : marker;
          }
        }
      } else {
        const { data: delivery } = await sb
          .from("whatsapp_deliveries")
          .select("id, tenant_id, recipient_phone, recipient_name, template_name, source, request_payload")
          .eq("external_id", event.id)
          .maybeSingle();

        if (delivery) {
          deliveryPhone = String(delivery.recipient_phone || "");
          deliveryTenantId = delivery.tenant_id ? String(delivery.tenant_id) : null;
          deliveryTipo = String(delivery.template_name || delivery.source || "aviso_gira");
          deliveryName = delivery.recipient_name ? String(delivery.recipient_name) : null;
          const req = (delivery.request_payload || {}) as Record<string, unknown>;
          deliveryMessage = typeof req.text === "string" ? req.text : String(delivery.template_name || "");
        }
      }

      const phoneToUse = logRow?.telefone || deliveryPhone;
      const tipoRow = String(logRow?.tipo || deliveryTipo || "").toLowerCase();
      const tenantIdToUse = logRow?.tenant_id ? String(logRow.tenant_id) : deliveryTenantId;
      const filhoIdToUse = logRow?.filho_id ? String(logRow.filho_id) : null;
      const originalMessageToUse = logRow?.mensagem || deliveryMessage;

      const isInternalMetaNotice =
        tipoRow === "sms_contingencia" ||
        tipoRow === "falha_entrega_membro_zelador" ||
        tipoRow === "resumo_disparo_gira";

      // Contingência definitiva via SMS (Comtele) quando a Meta falha a entrega no WhatsApp
      // APENAS para mensagens de membros com templates homologados (gira, acesso, mensalidade, mural).
      // NUNCA envia SMS para comunicados de admin, avisos internos ou tipos não homologados.
      const isSmsEligible =
        !isInternalMetaNotice &&
        (tipoRow.includes("gira") ||
         tipoRow.includes("evento") ||
         tipoRow.includes("dados_acesso") ||
         tipoRow.includes("acesso") ||
         tipoRow.includes("cadastro") ||
         tipoRow.includes("mensalidade") ||
         tipoRow.includes("cobranca") ||
         tipoRow.includes("financeiro") ||
         tipoRow.includes("mural") ||
         tipoRow.includes("transmissao"));

      if (isSmsEligible && phoneToUse && filhoIdToUse && tenantIdToUse) {
        try {
          const { triggerSmsFallbackForFailedDelivery } = await import("./comteleSms.js");
          void triggerSmsFallbackForFailedDelivery(sb, {
            logId: logRow?.id ? String(logRow.id) : undefined,
            phone: phoneToUse,
            tipo: logRow?.tipo || deliveryTipo || "aviso_gira",
            mensagemOriginal: originalMessageToUse,
            metaError: errText,
            tenantId: tenantIdToUse,
            filhoId: filhoIdToUse,
            nomeMembro: deliveryName,
          }).catch((smsErr: unknown) => {
            console.warn("[WHATSAPP] falha no fallback SMS Comtele:", smsErr);
          });
        } catch {
          /* ignore */
        }
      }

      // NUNCA disparar alertas individuais em texto livre/meta_text para o zelador ao falhar entrega de médium.
      // O médium com falha já recebe contingência homologada via SMS Comtele (isSmsEligible acima).
    }

    const { error } = await sb.from("whatsapp_logs").update(patch).eq("external_id", event.id);
    if (error) {
      console.warn("[WHATSAPP] webhook Meta update falhou:", error.message);
    } else {
      updated += 1;
      if (mapped === "failed") {
        console.error(`[WHATSAPP] Meta status failed wamid=${event.id.slice(0, 24)}… ${errText || "(sem detalhe)"}`);
      }
    }

    if(mapped==='failed'){try{const {retryFailedReceiptWhatsApp}=await import('./receiptWhatsApp.js');await retryFailedReceiptWhatsApp(sb,event.id);}catch{console.error('[receipt-whatsapp] atualização da entrega pendente');}}

    // Também atualiza mensagens outbound da caixa do admin (mesmo wamid).
    try {
      const { applyAdminInboxDeliveryStatus } = await import("./adminWhatsAppInbox.js");
      await applyAdminInboxDeliveryStatus(sb, event.id, mapped);
    } catch {
      /* tabela pode ainda não existir */
    }
  }
  return updated;
}

/** Processa statuses + mensagens inbound do webhook Meta. */
export async function processMetaCloudWebhook(
  sb: SupabaseClient,
  body: unknown
): Promise<{ statuses: number; inbound: number }> {
  const statuses = await applyMetaCloudStatusUpdates(sb, body);
  let inbound = 0;
  try {
    const { extractMetaInboundMessages, storeMetaInboundMessages } = await import(
      "./adminWhatsAppInbox.js"
    );
    inbound = await storeMetaInboundMessages(sb, body);

    const inboundList = extractMetaInboundMessages(body);
    if (inboundList.length > 0) {
      const { handleGiraAttendanceInbound } = await import(
        "./whatsappGiraAttendanceHandler.js"
      );
      const { handleTerreiroWinBackInbound } = await import(
        "./whatsappWinBackHandler.js"
      );
      const { handleQueroConhecerInbound, handleAutoProvisionInbound } = await import(
        "./whatsappQueroConhecerHandler.js"
      );
      const {handleReceiptWhatsAppInbound}=await import('./receiptWhatsApp.js');
      for (const msg of inboundList) {
        if((await handleReceiptWhatsAppInbound(sb,msg)).handled)continue;
        let isHandled = false;
        try {
          const res = await handleGiraAttendanceInbound(sb, msg);
          if (res?.handled) isHandled = true;
        } catch (attErr) {
          console.warn("[GIRA ATTENDANCE] falha ao processar presença via WhatsApp:", attErr);
        }
        try {
          const res = await handleTerreiroWinBackInbound(sb, msg);
          if (res) isHandled = true;
        } catch (wbErr) {
          console.warn("[WINBACK] falha ao processar clique de resgate via WhatsApp:", wbErr);
        }
        try {
          const res = await handleQueroConhecerInbound(sb, msg);
          if (res?.handled) isHandled = true;
        } catch (qcErr) {
          console.warn("[QUERO CONHECER] falha ao processar resposta automática:", qcErr);
        }
        try {
          const res = await handleAutoProvisionInbound(sb, msg);
          if (res?.handled) isHandled = true;
        } catch (provErr) {
          console.warn("[AUTO PROVISION] falha ao auto-provisionar conta:", provErr);
        }

        // DESATIVADO: Encaminhamento para IA de prospecção desligado.
        /*
        if (!isHandled) {
          try {
            const fwdHeaders: Record<string, string> = {
              "Content-Type": "application/json",
              "User-Agent": "AxeCloud-Backend/1.0",
            };
            const serviceKey = String(
              process.env.SUPABASE_SERVICE_ROLE_KEY || ""
            ).trim();
            if (serviceKey) {
              fwdHeaders["Authorization"] = `Bearer ${serviceKey}`;
            }
            fetch("https://axecloud.com.br/api/prospecting/webhook/whatsapp", {
              method: "POST",
              headers: fwdHeaders,
              body: JSON.stringify(body),
            }).catch((fwdErr) =>
              console.warn("[PROSPECTING] falha ao encaminhar inbound para prospect worker:", fwdErr)
            );
          } catch {
            // ignore network errors
          }
        }
        */
      }
    }
  } catch (err) {
    console.warn(
      "[WHATSAPP INBOX] store inbound falhou:",
      err instanceof Error ? err.message : err
    );
  }
  if (inbound > 0) {
    console.log(`[WHATSAPP INBOX] ${inbound} mensagem(ns) recebida(s)`);
  }
  return { statuses, inbound };
}
