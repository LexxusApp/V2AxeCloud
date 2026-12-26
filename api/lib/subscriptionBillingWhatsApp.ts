import fs from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatAmountLabelFromCents, normalizeBillingCycle } from "./plansCatalog.js";
import { isMetaCloudDirectConfigured, sendMetaCloudTemplate, sendMetaCloudText } from "./metaCloudSend.js";
import { resolveTenantPremiumAmountCents } from "./premiumPricing.js";
import { resolveLeaderId } from "./tenantAccess.js";
import { normalizeBrazilMsisdn } from "./welcomeMessage.js";
import { resolveEfiPixEnv, efiPixCreateImmediateCharge, efiPixGetCob } from "./efiPixApi.js";
import {
  buildCobrancaAssinaturaComponents,
  resolveMetaTemplateLanguage,
} from "./whatsappMetaCloud.js";
import { configureWhatsAppDeliveryTracking } from "./whatsappDeliveryTracking.js";

import {persistEfiSubscriptionCharge} from './efiPixSubscription.js';

const TEMPLATE = "cobranca_assinatura_pix_order_img_v1";
const BR_TZ = "America/Sao_Paulo";

let cachedBannerMediaId: string | null = null;
let cachedBannerMediaIdExpiresAt = 0;

/**
 * Garante media_id válido para o banner do template interativo.
 * Se expirar ou faltar, faz upload automático do arquivo local.
 */
async function resolveBillingBannerMediaId(refresh = false): Promise<string> {
  if (!refresh && cachedBannerMediaId && Date.now() < cachedBannerMediaIdExpiresAt) return cachedBannerMediaId;

  const token = process.env.WA_META_TOKEN || process.env.META_WHATSAPP_ACCESS_TOKEN;
  const phoneId = process.env.WA_PHONE_NUMBER_ID || process.env.META_WHATSAPP_PHONE_NUMBER_ID;
  const bannerPath = path.resolve(process.cwd(), "public/banner-assinatura-pix.jpg");

  if (token && phoneId && fs.existsSync(bannerPath)) {
    try {
      const fileBytes = fs.readFileSync(bannerPath);
      const form = new FormData();
      form.append("messaging_product", "whatsapp");
      form.append("type", "image/jpeg");
      form.append("file", new Blob([fileBytes], { type: "image/jpeg" }), "banner-assinatura-pix.jpg");

      const res = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/media`, {
        signal: AbortSignal.timeout(20_000),
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      if (res.ok) {
        const data = await res.json() as { id: string };
        if (data?.id) {
          cachedBannerMediaId = data.id;
          cachedBannerMediaIdExpiresAt = Date.now() + 12 * 3600_000;
          return data.id;
        }
      }
    } catch (e) {
      console.warn("[SUBSCRIPTION WA] Falha no auto-upload do banner:", e);
    }
  }

  throw new Error("Não foi possível publicar o banner da cobrança na Meta.");
}

function isRejectedBillingBanner(row: {
  status: string; error_code: string | null; response_payload: unknown;
} | null): boolean {
  const payload = row?.response_payload as { meta?: { error?: { error_data?: { details?: string } } } } | null;
  return row?.status === "failed" && String(row.error_code) === "131009"
    && /media id.*(expired|does not exist)/i.test(payload?.meta?.error?.error_data?.details || "");
}

function buildCobrancaAssinaturaOrderDetailsComponents(
  nome: string,
  terreiro: string,
  vencimento: string,
  amountCents: number,
  pixCode: string,
  pixKey: string,
  mediaIdOrUrl: string,
): any[] {
  const headerParam: Record<string, unknown> = mediaIdOrUrl.startsWith("http")
    ? { type: "image", image: { link: mediaIdOrUrl } }
    : { type: "image", image: { id: mediaIdOrUrl } };

  return [
    {
      type: "header",
      parameters: [headerParam],
    },
    {
      type: "body",
      parameters: [
        { type: "text", text: String(nome || "Zelador").slice(0, 60) },
        { type: "text", text: String(terreiro || "Terreiro").slice(0, 80) },
        { type: "text", text: String(vencimento).slice(0, 80) },
      ],
    },
    {
      type: "button",
      sub_type: "order_details",
      index: 0,
      parameters: [
        {
          type: "action",
          action: {
            order_details: {
              reference_id: `OR_${Date.now()}`,
              type: "digital-goods",
              payment_type: "br",
              currency: "BRL",
              total_amount: {
                value: amountCents,
                offset: 100,
              },
              payment_settings: [
                {
                  type: "pix_dynamic_code",
                  pix_dynamic_code: {
                    code: pixCode,
                    merchant_name: "AxéCloud",
                    key: pixKey,
                    key_type: "EVP",
                  },
                },
              ],
              order: {
                status: "pending",
                items: [
                  {
                    retailer_id: "axecloud-premium",
                    name: "Plano Premium AxéCloud",
                    amount: { value: amountCents, offset: 100 },
                    quantity: 1,
                  },
                ],
                subtotal: { value: amountCents, offset: 100 },
              },
            },
          },
        },
      ],
    },
  ];
}

function saoPauloYmd(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BR_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function ymdUtcDays(value: string): number {
  const match = String(value || "").slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return Number.NaN;
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000);
}

export function subscriptionBillingReminderOffset(expiresAt: string, now = new Date()): number | null {
  const today = ymdUtcDays(saoPauloYmd(now));
  const expiryYmd = String(expiresAt || "").slice(0, 10);
  const expiry = ymdUtcDays(expiryYmd);
  if (!Number.isFinite(today) || !Number.isFinite(expiry)) return null;
  const offset = expiry - today;
  return offset === 0 || offset === 1 ? offset : null;
}

function firstName(value: unknown): string {
  const name = String(value || "").trim().split(/\s+/).find(Boolean) || "Zelador";
  return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
}

function formatDateBr(ymd: string): string {
  const [year, month, day] = ymd.split("-");
  return `${day}/${month}/${year}`;
}

export async function runSubscriptionBillingReminders(
  sb: SupabaseClient,
  now = new Date(),
  retryTenantId?: string,
): Promise<{ sent: number; skipped: number; errors: number }> {
  let sent = 0;
  let skipped = 0;
  let errors = 0;
  if (process.env.DISABLE_SUBSCRIPTION_BILLING_WA === "true") {
    console.log("[SUBSCRIPTION WA] Disparos desativados por DISABLE_SUBSCRIPTION_BILLING_WA.");
    return { sent, skipped: 1, errors };
  }
  if (!isMetaCloudDirectConfigured()) return { sent, skipped: 1, errors };
  configureWhatsAppDeliveryTracking(sb);

  let query = sb
    .from("subscriptions")
    .select("id, status, expires_at, billing_cycle")
    .eq("status", "active")
    .not("expires_at", "is", null);
  if (retryTenantId) query = query.eq("id", retryTenantId);
  const { data: subscriptions, error } = await query.limit(500);
  if (error) {
    console.error("[SUBSCRIPTION WA] query:", error.message);
    return { sent, skipped, errors: 1 };
  }

  for (const subscription of subscriptions || []) {
    const expiresAt = String(subscription.expires_at || "");
    const offset = subscriptionBillingReminderOffset(expiresAt, now);
    if (offset == null) {
      skipped++;
      continue;
    }
    const tenantRef = String((subscription as any).tenant_id || subscription.id || "").trim();
    if (!tenantRef) {
      skipped++;
      continue;
    }

    try {
      const leaderId = await resolveLeaderId(sb, tenantRef);
      const { data: profile } = await sb
        .from("perfil_lider")
        .select("id, tenant_id, nome_terreiro, cargo, email, whatsapp, whatsapp_publico")
        .eq("id", leaderId)
        .maybeSingle();
      if (!profile) {
        skipped++;
        continue;
      }
      const authResult = await sb.auth.admin.getUserById(leaderId);
      let phone = normalizeBrazilMsisdn(
        String(authResult.data?.user?.user_metadata?.whatsapp || profile.whatsapp || profile.whatsapp_publico || "")
      );
      if (!phone && !retryTenantId) {
        const { data: lastLog } = await sb
          .from("whatsapp_logs")
          .select("telefone")
          .eq("tenant_id", leaderId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (lastLog?.telefone) {
          phone = normalizeBrazilMsisdn(String(lastLog.telefone));
        }
      }
      if (!phone) {
        skipped++;
        continue;
      }

      const expiryYmd = expiresAt.slice(0, 10);
      const dedupe = `ASSINATURA:${expiryYmd}:D-${offset}`;
      const { count } = await sb
        .from("whatsapp_logs")
        .select("id", { count: "exact", head: true })
        .eq("tenant_id", leaderId)
        .eq("tipo", "cobranca_assinatura")
        .ilike("mensagem", `%${dedupe}%`);
      if ((count || 0) > 0) {
        skipped++;
        continue;
      }

      const cycle = normalizeBillingCycle(subscription.billing_cycle);
      const amount = await resolveTenantPremiumAmountCents(sb, leaderId, cycle);
      const valueLabel = formatAmountLabelFromCents(amount);
      const expiryLabel = offset === 1
        ? `vence amanha, no dia ${formatDateBr(expiryYmd)}`
        : `vence hoje, no dia ${formatDateBr(expiryYmd)}`;
      const pixEnv = resolveEfiPixEnv();
      let pixCopyPaste: string | null = null;
      const idempotencyKey = `subscription-billing:${leaderId}:${expiryYmd}:d${offset}`;
      async function rejectedBanner() {
        const { data, error } = await sb.from("whatsapp_deliveries")
          .select("status,error_code,response_payload")
          .eq("tenant_id", leaderId).eq("idempotency_key", idempotencyKey).maybeSingle();
        if (error) throw error;
        return isRejectedBillingBanner(data);
      }
      if (retryTenantId) {
        if (offset !== 0 || !pixEnv || !(await rejectedBanner())) {
          throw new Error("O envio original com Pix e banner rejeitado não foi localizado.");
        }
        const { data: original, error: originalError } = await sb.from("payment_webhook_events")
          .select("charge_id,amount_cents").eq("tenant_id", leaderId).eq("provider", "efi_pix")
          .in("event_type", ["pix_created", "pix_whatsapp_prepared"])
          .filter("payload->>source", "eq", "whatsapp_subscription_billing")
          .gte("occurred_at", `${expiryYmd}T00:00:00-03:00`)
          .order("occurred_at", { ascending: false }).limit(1).maybeSingle();
        if (originalError) throw originalError;
        if (!original?.charge_id || original.amount_cents !== amount) throw new Error("Pix original não identificado.");
        const charge = await efiPixGetCob(pixEnv, original.charge_id);
        if (charge.paid) { skipped++; continue; }
        const expiresAt = Date.parse(charge.createdAt || "") + (charge.expirationSeconds ?? NaN) * 1000;
        if (charge.status === "ATIVA" && charge.copyPaste && expiresAt > Date.now()) pixCopyPaste = charge.copyPaste;
        else if (charge.status === "ATIVA" && !Number.isFinite(expiresAt)) {
          throw new Error("Não foi possível confirmar a validade do Pix original.");
        }
      }

      // No D-1 (1 dia antes): apenas avisa que vai encerrar amanhã, sem gerar cobrança Pix.
      // No D-0 (no dia): gera cobrança Pix imediata e envia com botão e código Pix para pagar.
      const shouldGeneratePix = offset === 0;

      if (shouldGeneratePix && pixEnv && !pixCopyPaste) {
        try {
          const charge = await efiPixCreateImmediateCharge(pixEnv, {
            tenantId: leaderId,
            amountCents: amount,
            payerName: String(profile.cargo || profile.nome_terreiro || "Zelador"),
            description: `AxéCloud Premium — ${profile.nome_terreiro || "Terreiro"}`,
            expirationSeconds: 259200, // 3 dias de validade para cobrança enviada no WhatsApp
          });
          if (charge?.copyPaste) {
            await persistEfiSubscriptionCharge(sb,{tenantId:leaderId,charge,amountCents:amount,billingCycle:cycle,source:'whatsapp_subscription_billing'});
            pixCopyPaste = charge.copyPaste;
          }
        } catch (pixErr) {
          console.warn("[SUBSCRIPTION WA] Falha ao gerar Pix imediato Efí:", pixErr);
        }
      }
      if (retryTenantId && !pixCopyPaste) throw new Error("Não foi possível disponibilizar um Pix válido.");

      // D-0 (dia do vencimento): template oficial com foto do plano, dados do pedido e botão [ Copiar código Pix ]
      // D-1 (1 dia antes): apenas template de lembrete com botão para renovar no portal (sem Pix avulso)
      let resolvedTemplate: string;
      let components: any[];

      if (offset === 0 && pixCopyPaste && pixEnv?.pixKey) {
        const bannerMediaId = await resolveBillingBannerMediaId();
        resolvedTemplate = TEMPLATE;
        components = buildCobrancaAssinaturaOrderDetailsComponents(
          firstName(profile.cargo),
          String(profile.nome_terreiro || "Seu terreiro"),
          expiryLabel,
          amount,
          pixCopyPaste,
          pixEnv.pixKey,
          bannerMediaId,
        );
      } else {
        resolvedTemplate = "cobranca_assinatura_axecloud";
        components = buildCobrancaAssinaturaComponents(
          firstName(profile.cargo),
          String(profile.nome_terreiro || "Seu terreiro"),
          expiryLabel,
          valueLabel,
        );
      }

      const tracking = {
        tenantId: leaderId,
        recipientName: String(profile.cargo || "Zelador"),
        source: "billing",
        sourceId: leaderId,
        idempotencyKey,
        metadata: { billingCycle: cycle, expiresAt: expiryYmd, offset },
      };
      const deliver = (key: string) => sendMetaCloudTemplate(phone, resolvedTemplate,
        resolveMetaTemplateLanguage(), components, { ...tracking, idempotencyKey: key });
      const recoveryKey = `${idempotencyKey}:banner-refresh`;
      let out;
      try {
        out = await deliver(retryTenantId ? recoveryKey : idempotencyKey);
      } catch (error) {
        if (retryTenantId || resolvedTemplate !== TEMPLATE || !(await rejectedBanner())) throw error;
        components[0].parameters[0].image = { id: await resolveBillingBannerMediaId(true) };
        out = await deliver(recoveryKey);
      }

      if (!(out as any).queued && !out.messageId) throw new Error("A Meta não confirmou o disparo.");
      await sb.from("whatsapp_logs").insert({
        tenant_id: leaderId,
        filho_id: null,
        tipo: "cobranca_assinatura",
        telefone: phone,
        mensagem: `${dedupe} · ${expiryLabel} · ${valueLabel}`,
        status: (out as any).queued?'queued':"sent",
        external_id: (out as any).queued?'night_'+(out as any).nightQueueId:out.messageId || `subscription_${Date.now()}_${leaderId.slice(0, 8)}`,
      });
      sent++;
    } catch (sendError) {
      errors++;
      console.error("[SUBSCRIPTION WA] reminder:", sendError instanceof Error ? sendError.message : sendError);
    }
  }
  return { sent, skipped, errors };
}
