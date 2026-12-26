import { loadPlansCatalog } from "./plansCatalog.js";
import type { Express, Request, Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import QRCode from "qrcode";
import {
  efiCreateCardSubscriptionOneStep,
  efiGetCharge,
  efiGetSubscription,
  resolveEfiEnv,
  resolveEfiPayeeCode,
} from "./efiPay.js";
import {
  EFI_CARD_PIX_FALLBACK_MESSAGE,
  isEfiCardProcessingFailure,
} from "../../lib/efiCardCheckoutError.js";
import { EFI_CARD_CHECKOUT_ENABLED } from "../../lib/checkoutPaymentMethods.js";
import {
  asaasFindOrCreateCustomer,
  asaasProcessCardPayment,
  hasAsaasConfigured, asaasGetPayment, asaasGetPixQrCode, asaasCreatePixPayment, asaasFindPaymentByReference,

} from "./asaasClient.js";
import {
  hasStripeConfigured,
  stripeGetPaymentIntent,
} from "./stripeClient.js";
import {
  efiPixCreateImmediateCharge,
  efiPixGetAccessToken,
  efiPixGetCob,
  getEfiPixSetupDiagnostics,
  resolveEfiPixEnv,
} from "./efiPixApi.js";
import {
  formatAmountLabelFromCents,
  normalizeBillingCycle,
  type BillingCycle,
} from "./plansCatalog.js";
import {
  activateTenantSubscription,
  efiNotificationUrl,
  resolvePremiumOnboardingAmountCents,
} from "./tenantOnboarding.js";
import {
  ensurePendingSubscriptionRow,
  updateSubscriptionResilient,
} from "./subscriptionDb.js";
import { checkoutRateLimit, apiReadRateLimit } from "./rateLimit.js";
import { isSubscriptionAccessActive } from "./subscriptionAccess.js";
import { verifyUser } from "./verifyUser.js";
import { getBearerToken } from "./requireAuth.js";
import { assertUserCanAccessTenant } from "./tenantAccess.js";
import { safeErrorMessage } from "./safeError.js";
import { secureCompare } from "./secureCompare.js";
import {
  normalizePaymentStatus,
  paymentEventKey,
  recordPaymentEvent,
} from "./paymentEvents.js";

import { resolveClientIp } from "./clientIp.js";
import { loadAsaasBillingProfile } from './asaasBillingProfile.js';
import { asaasCheckoutReference, confirmAsaasSubscriptionPayment, parseAsaasCheckoutReference } from "./asaasSubscription.js";

import {confirmEfiPixSubscriptionPayment} from './efiPixSubscription.js';

type Deps = {
  supabaseAdmin: SupabaseClient;
};

// Mantenha desativado inclusive no piloto. Consultas de cobranças anteriores continuam disponíveis.
function isPilotCheckoutTenant(_tenantId?: string | null, _email?: string | null): boolean {
  return false;
}

type ExistingPixCharge = Awaited<ReturnType<typeof efiPixGetCob>>;

export function isReusableEfiPixCharge(
  charge: ExistingPixCharge,
  nowMs = Date.now()
): boolean {
  if (charge.status !== "ATIVA" || !charge.copyPaste) return false;
  if (!charge.createdAt || !charge.expirationSeconds) return true;
  const createdAtMs = new Date(charge.createdAt).getTime();
  if (!Number.isFinite(createdAtMs)) return true;
  return createdAtMs + charge.expirationSeconds * 1000 > nowMs + 30_000;
}

async function resolveTenantFromAuth(
  supabaseAdmin: SupabaseClient,
  req: Request,
  bodyTenantId?: string
): Promise<{ tenantId: string; email: string } | null> {
  const token = getBearerToken(req);
  if (!token) return null;

  const { user, error } = await verifyUser(supabaseAdmin, token);
  if (error || !user) return null;

  const requested = String(req.query.tenantId || bodyTenantId || user.id).trim();
  const ok = await assertUserCanAccessTenant(supabaseAdmin, user, requested);
  if (!ok) return null;

  return { tenantId: requested, email: user.email || "" };
}

async function assertPendingSubscription(
  supabaseAdmin: SupabaseClient,
  tenantId: string,
  purpose: string
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  await ensurePendingSubscriptionRow(supabaseAdmin, tenantId);

  const { data: sub } = await supabaseAdmin
    .from("subscriptions")
    .select("status, expires_at")
    .eq("id", tenantId)
    .maybeSingle();

  const isPilotTester = tenantId === "fad75b91-d2eb-4805-b5a3-c19e8a073bed";
  if (!isPilotTester && purpose !== "renewal" && isSubscriptionAccessActive(sub)) {
    return { ok: false, status: 200, error: "already_active" };
  }
  return { ok: true };
}

export function registerEfiCheckoutRoutes(app: Express, { supabaseAdmin }: Deps) {
  app.get('/api/v1/checkout/asaas/billing', apiReadRateLimit, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const tenant = await resolveTenantFromAuth(supabaseAdmin, req);
    if (!tenant) return res.status(401).json({ error: 'Não autorizado' });
    if (!isPilotCheckoutTenant(tenant.tenantId, tenant.email)) return res.status(403).json({ error: 'Checkout não disponível.' });
    try {
      const billing = await loadAsaasBillingProfile(supabaseAdmin, tenant.tenantId);
      // CPF stays on the server; the client only needs to know whether to ask.
      return res.json({ hasCpf: !!billing.cpf, pixReady: !!billing.customerId && !!billing.cpf,
        postalCode: billing.postalCode, addressNumber: billing.addressNumber, phone: billing.phone });
    } catch {
      return res.status(503).json({ error: 'Não foi possível consultar os dados de cobrança. Tente novamente.' });
    }
  });
  app.post("/api/v1/checkout/asaas/webhook", async (req: Request, res: Response) => {
    const expected = String(process.env.ASAAS_WEBHOOK_TOKEN || "").trim();
    const supplied = String(req.headers["asaas-access-token"] || "").trim();
    if (!expected || !supplied || !secureCompare(supplied, expected)) return res.status(401).json({ error: "Unauthorized" });
    if (!["PAYMENT_CONFIRMED", "PAYMENT_RECEIVED"].includes(String(req.body?.event || ""))) return res.json({ received: true });
    const id = String(req.body?.payment?.id || "");
    if (!/^pay_[A-Za-z0-9_]+$/.test(id)) return res.status(400).json({ error: "Invalid payment" });
    try {
      const payment = await asaasGetPayment(id);
      // Other payments in this Asaas account are outside the subscription checkout.
      if (!parseAsaasCheckoutReference(payment.externalReference)) return res.json({ received: true });
      await confirmAsaasSubscriptionPayment(supabaseAdmin, payment);
      return res.json({ received: true });
    } catch {
      return res.status(503).json({ error: "Confirmação temporariamente indisponível. Tente novamente." });
    }
  });
  // Health-check público, limitado por IP e sem detalhes sensíveis. Permite que
  // a monitoração detecte falhas de certificado mTLS/OAuth antes do checkout.
  app.get("/api/v1/checkout/efi/health", apiReadRateLimit, async (_req: Request, res: Response) => {
    const pixEnv = resolveEfiPixEnv();
    if (!pixEnv) {
      return res.status(503).json({ status: "unavailable", provider: "efi-pix" });
    }

    try {
      const accessToken = await efiPixGetAccessToken(pixEnv);
      return res.status(accessToken ? 200 : 503).json({
        status: accessToken ? "ok" : "unavailable",
        provider: "efi-pix",
        checkedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.error("[EFI_PUBLIC_HEALTH] OAuth/mTLS indisponível:", safeErrorMessage(error));
      return res.status(503).json({
        status: "unavailable",
        provider: "efi-pix",
        checkedAt: new Date().toISOString(),
      });
    }
  });
  // Diagnóstico administrativo e sem efeitos colaterais do canal PIX.
  // Valida certificado mTLS + OAuth na Efí, sem criar cobrança ou alterar assinatura.
  app.get("/api/admin/efi-health", async (req: Request, res: Response) => {
    const expectedSecret = String(process.env.EFI_WEBHOOK_SECRET || "").trim();
    const headerSecret = String(req.headers["x-efi-webhook-secret"] || "").trim();
    const bearer = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
    const suppliedSecret = headerSecret || bearer;

    if (!expectedSecret || !suppliedSecret || !secureCompare(suppliedSecret, expectedSecret)) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const pixEnv = resolveEfiPixEnv();
    if (!pixEnv) {
      return res.status(503).json({
        ok: false,
        configured: false,
        oauth: false,
        error: "efi_pix_not_configured",
      });
    }

    const startedAt = Date.now();
    try {
      const accessToken = await efiPixGetAccessToken(pixEnv);
      return res.json({
        ok: Boolean(accessToken),
        configured: true,
        oauth: Boolean(accessToken),
        sandbox: pixEnv.sandbox,
        latencyMs: Date.now() - startedAt,
        checkedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.error("[EFI_HEALTH] OAuth/mTLS indisponível:", safeErrorMessage(error));
      return res.status(503).json({
        ok: false,
        configured: true,
        oauth: false,
        sandbox: pixEnv.sandbox,
        latencyMs: Date.now() - startedAt,
        checkedAt: new Date().toISOString(),
        error: "efi_oauth_unavailable",
      });
    }
  });
  app.get("/api/v1/checkout/efi/plans", apiReadRateLimit, async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const tenant = await resolveTenantFromAuth(supabaseAdmin, req);
      if (!tenant) return res.status(401).json({ error: "Acesso à casa não confirmado." });
      const [catalog, price_cents] = await Promise.all([
        loadPlansCatalog(supabaseAdmin),
        resolvePremiumOnboardingAmountCents(supabaseAdmin, tenant.tenantId, "monthly"),
      ]);
      return res.json({ plans: { ...catalog, premium: {
        ...catalog.premium, price_cents, price: price_cents / 100,
      } } });
    } catch {
      return res.status(503).json({ error: "Não foi possível confirmar o preço." });
    }
  });

  app.get("/api/v1/checkout/efi/config", apiReadRateLimit, async (req: Request, res: Response) => {
    const efi = resolveEfiEnv();
    const pix = resolveEfiPixEnv();
    const payeeCode = resolveEfiPayeeCode();

    if (!efi) {
      return res.status(503).json({ error: "EFI Cobranças não configurado." });
    }

    res.setHeader("Cache-Control", "private, no-store, must-revalidate");

    const tenant = await resolveTenantFromAuth(supabaseAdmin, req);
    const requestedTenant = String(req.query.tenantId || "").trim();
    if (requestedTenant && !tenant) return res.status(401).json({ error: "Acesso à casa não confirmado." });
    const isPilotTester =
      isPilotCheckoutTenant(tenant?.tenantId, tenant?.email) ||
      isPilotCheckoutTenant(requestedTenant, null);
    const useAsaas = isPilotTester && hasAsaasConfigured();
    const billingCycle = normalizeBillingCycle(req.query.billingCycle);
    let amountCents: number;
    try {
      amountCents = await resolvePremiumOnboardingAmountCents(supabaseAdmin, tenant?.tenantId, billingCycle);
    } catch {
      return res.status(503).json({ error: "Não foi possível confirmar o preço da casa." });
    }
    const cardAvailable = isPilotTester ? useAsaas : EFI_CARD_CHECKOUT_ENABLED;
    const publicConfig = {
      amountCents,
      amountLabel: formatAmountLabelFromCents(amountCents),
      billingCycle,
      periodLabel: billingCycle === "annual" ? "/ano" : "/mês",
      pixAvailable: useAsaas || (!isPilotTester && !!pix),
      cardAvailable,
      cardTokenizationReady: cardAvailable,
      cardProvider: isPilotTester ? "asaas" : "efi",
      pixProvider: isPilotTester ? "asaas" : "efi",
    };

    if (!tenant) {
      return res.json(publicConfig);
    }

    const pixDiagnostics = useAsaas || pix ? undefined : getEfiPixSetupDiagnostics();
    res.json({
      ...publicConfig,
      sandbox: useAsaas ? /sandbox/.test(process.env.ASAAS_BASE_URL || "") : efi?.sandbox || false,
      payeeCode: payeeCode || null,
      ...(pixDiagnostics ? { pixSetup: pixDiagnostics } : {}),
      ...(EFI_CARD_CHECKOUT_ENABLED && !payeeCode
        ? {
            cardSetup: {
              issues: [
                "Defina EFI_PAYEE_CODE nos secrets do Worker (painel Efí → API → Introdução → Identificador de conta).",
              ],
            },
          }
        : {}),
    });
  });

  app.get("/api/v1/checkout/efi/context", async (req: Request, res: Response) => {
    const tenant = await resolveTenantFromAuth(supabaseAdmin, req);
    if (!tenant) return res.status(401).json({ error: "Não autorizado" });

    const { data: profile } = await supabaseAdmin
      .from("perfil_lider")
      .select("nome_terreiro, cargo, email")
      .eq("id", tenant.tenantId)
      .maybeSingle();

    const { data: sub } = await supabaseAdmin
      .from("subscriptions")
      .select("status, expires_at, billing_cycle, efi_charge_id, efi_pix_txid, efi_subscription_id")
      .eq("id", tenant.tenantId)
      .maybeSingle();

    res.json({
      tenantId: tenant.tenantId,
      email: profile?.email || tenant.email,
      nomeTerreiro: profile?.nome_terreiro || "",
      nomeZelador: profile?.cargo || "",
      subscriptionStatus: sub?.status || "pending",
      // Trial expirado pode manter status "active" + expires_at passado — não liberar acesso.
      active: isSubscriptionAccessActive(sub),
      billingCycle: normalizeBillingCycle(sub?.billing_cycle),
      efiPixTxid: sub?.efi_pix_txid || null,
      efiSubscriptionId: sub?.efi_subscription_id || null,
    });
  });

  app.post("/api/v1/checkout/efi/pix", checkoutRateLimit, async (req: Request, res: Response) => {
    let auditTenantId: string | null = null;
    let auditBillingCycle: BillingCycle = "monthly";
    let auditAmountCents: number | null = null;
    let auditPhase = "request";
    try {
      const tenant = await resolveTenantFromAuth(supabaseAdmin, req, req.body?.tenantId);
      if (!tenant) return res.status(401).json({ error: "Não autorizado" });
      auditTenantId = tenant.tenantId;

      const useAsaas = isPilotCheckoutTenant(tenant.tenantId, tenant.email);
      if (useAsaas && !hasAsaasConfigured()) return res.status(503).json({ error: "Asaas não configurado." });
      const pixEnv = useAsaas ? null : resolveEfiPixEnv();
      if (!useAsaas && !pixEnv) {
        return res.status(503).json({
          error:
            "PIX indisponível. Configure EFI_PIX_KEY e o certificado (.p12) em EFI_PIX_CERT_BASE64 ou EFI_PIX_CERT_PATH.",
        });
      }

      const purpose = String(req.body?.purpose || "onboarding").toLowerCase();
      const billingCycle = normalizeBillingCycle(req.body?.billingCycle);
      auditBillingCycle = billingCycle;
      const pending = await assertPendingSubscription(supabaseAdmin, tenant.tenantId, purpose);
      if (pending.ok === false) {
        if (pending.error === "already_active") {
          return res.json({
            alreadyActive: true,
            message: "Assinatura já está ativa. Acesse o painel.",
          });
        }
        return res.status(pending.status).json({ error: pending.error });
      }

      const { data: existingSubscription } = await supabaseAdmin
        .from("subscriptions")
        .select("efi_pix_txid, pending_billing_cycle, billing_cycle")
        .eq("id", tenant.tenantId)
        .maybeSingle();

      const existingTxid = String(existingSubscription?.efi_pix_txid || "").trim();
      const existingCycle = normalizeBillingCycle(
        existingSubscription?.pending_billing_cycle || existingSubscription?.billing_cycle
      );

      if (useAsaas) {
        const amountCents = await resolvePremiumOnboardingAmountCents(supabaseAdmin, tenant.tenantId, billingCycle);
        auditAmountCents = amountCents;
        if (existingTxid.startsWith("pay_") && existingSubscription?.pending_billing_cycle && existingCycle === billingCycle) {
          const existing = await asaasGetPayment(existingTxid);
          const reference = parseAsaasCheckoutReference(existing.externalReference);
          if (!reference || reference.tenantId !== tenant.tenantId || reference.billingCycle !== billingCycle || reference.amountCents !== amountCents) {
            return res.status(409).json({ error: "A cobrança pendente não corresponde a este plano." });
          }
          const confirmation = await confirmAsaasSubscriptionPayment(supabaseAdmin, existing, tenant.tenantId);
          if (confirmation.paid) return res.json({ alreadyActive: true, paid: true });
          if (!existing.deleted && existing.status === "PENDING") {
            const qr = await asaasGetPixQrCode(existingTxid);
            if (qr.expiresIn > 30) return res.json({ txid: existingTxid, ...qr,
              qrCodeDataUrl: await QRCode.toDataURL(qr.copyPaste, { width: 280, margin: 2 }),
              status: "ATIVA", billingCycle, reused: true });
          }
        }
        const { data: profile } = await supabaseAdmin.from("perfil_lider")
          .select("nome_terreiro, cargo, email").eq("id", tenant.tenantId).maybeSingle();
        const cpf = String(req.body?.customer?.cpf || "").replace(/\D/g, "");
        const registered = !cpf ? await loadAsaasBillingProfile(supabaseAdmin, tenant.tenantId) : null;
        if (cpf.length !== 11 && !(registered?.customerId && registered.cpf)) return res.status(400).json({ error: "Complete o CPF do pagador no cadastro para gerar o Pix." });
        const customer = registered?.customerId && registered.cpf ? { customerId: registered.customerId, error: undefined }
          : await asaasFindOrCreateCustomer({ name: profile?.cargo || profile?.nome_terreiro || "Cliente AxéCloud",
          email: profile?.email || tenant.email, cpfCnpj: cpf });
        if (!customer.customerId) return res.status(400).json({ error: customer.error || "Não foi possível preparar o pagador no Asaas." });
        auditPhase = "provider";
        const payment = await asaasCreatePixPayment({ customerId: customer.customerId, value: amountCents / 100,
          description: `AxéCloud Premium ${billingCycle === "annual" ? "Anual" : "Mensal"}`,
          externalReference: asaasCheckoutReference(tenant.tenantId, billingCycle, amountCents) });
        // Persist the provider ID before requesting its QR code, so a retry reuses this charge.
        const saved = await updateSubscriptionResilient(supabaseAdmin, tenant.tenantId, {
          efi_pix_txid: payment.id, efi_charge_id: `pix:${payment.id}`, payment_provider: "asaas_pix",
          pending_billing_cycle: billingCycle, updated_at: new Date().toISOString() });
        if (saved.error) throw new Error("Cobrança criada no Asaas. Não foi possível salvar a referência; fale com o suporte antes de gerar outra.");
        const qr = await asaasGetPixQrCode(payment.id);
        await recordPaymentEvent(supabaseAdmin, { provider: "asaas_pix", externalId: paymentEventKey([payment.id, "created"]),
          tenantId: tenant.tenantId, eventType: "pix_created", status: "pending", paymentMethod: "pix", amountCents,
          billingCycle, chargeId: payment.id, message: "Pix Asaas gerado.", metadata: { purpose } });
        return res.json({ txid: payment.id, ...qr, qrCodeDataUrl: await QRCode.toDataURL(qr.copyPaste, { width: 280, margin: 2 }),
          status: "ATIVA", billingCycle });
      }

      if (existingTxid && !existingTxid.startsWith("pay_") && !existingTxid.startsWith("pi_") && existingCycle === billingCycle && pixEnv) {
        const existingCharge = await efiPixGetCob(pixEnv, existingTxid);
        if (existingCharge.paid) {
          const confirmed=await confirmEfiPixSubscriptionPayment(supabaseAdmin,existingTxid,{expectedTenantId:tenant.tenantId,source:'checkout_reuse',verifyBank:async()=>existingCharge});
          // An old paid Pix already credited to an expired period cannot renew again.
          // Continue below to create a new charge instead of falsely announcing access.
          if (!confirmed.replayed || isSubscriptionAccessActive({status:'active',expires_at:confirmed.expiresAt})) {
            return res.json({alreadyActive:true,paid:true,message:"Pagamento confirmado. Acesso liberado."});
          }
        }
        if (isReusableEfiPixCharge(existingCharge)) {
          const qrCodeDataUrl = await QRCode.toDataURL(existingCharge.copyPaste!, {
            margin: 2,
            width: 280,
            color: { dark: "#000000", light: "#ffffff" },
          });
          return res.json({
            txid: existingTxid,
            copyPaste: existingCharge.copyPaste,
            qrCodeDataUrl,
            status: existingCharge.status,
            expiresIn: existingCharge.expirationSeconds || 86400,
            billingCycle,
            reused: true,
          });
        }
      }

      const { data: profile } = await supabaseAdmin
        .from("perfil_lider")
        .select("nome_terreiro, cargo, email")
        .eq("id", tenant.tenantId)
        .maybeSingle();

      const payerName = String(req.body?.payerName || profile?.cargo || profile?.nome_terreiro || "Cliente").trim();
      const payerCpf = String(req.body?.cpf || "").trim();

      const amountCents = await resolvePremiumOnboardingAmountCents(
        supabaseAdmin,
        tenant.tenantId,
        billingCycle
      );
      auditAmountCents = amountCents;
      await recordPaymentEvent(supabaseAdmin, {
        provider: "efi_pix",
        externalId: paymentEventKey([tenant.tenantId, Date.now(), "requested"]),
        tenantId: tenant.tenantId,
        eventType: "pix_requested",
        status: "processing",
        paymentMethod: "pix",
        amountCents,
        billingCycle,
        message: "Solicitação de PIX iniciada no checkout.",
        metadata: { purpose },
      });
      auditPhase = "provider";
      const charge = await efiPixCreateImmediateCharge(pixEnv, {
        tenantId: tenant.tenantId,
        amountCents,
        payerName,
        payerCpf: payerCpf || undefined,
        description: `AxéCloud Premium ${billingCycle === "annual" ? "Anual" : "Mensal"} — ${profile?.nome_terreiro || "Terreiro"}`,
        expirationSeconds: 86400, // 24 horas de validade para checkout na web
      });

      const qrCodeDataUrl = await QRCode.toDataURL(charge.copyPaste, {
        margin: 2,
        width: 280,
        color: { dark: "#000000", light: "#ffffff" },
      });

      const { error: subUpErr } = await updateSubscriptionResilient(supabaseAdmin, tenant.tenantId, {
        efi_pix_txid: charge.txid,
        efi_charge_id: `pix:${charge.txid}`,
        payment_provider: "efi_pix",
        pending_billing_cycle: billingCycle,
        updated_at: new Date().toISOString(),
      });
      if (subUpErr) {
        console.error("[checkout/pix] subscription update:", subUpErr.message);
      }

      if (!charge.copyPaste?.trim()) {
        return res.status(502).json({ error: "EFI Pix: código copia e cola ausente na resposta." });
      }

      await recordPaymentEvent(supabaseAdmin, {
        provider: "efi_pix",
        externalId: paymentEventKey([charge.txid, "created"]),
        tenantId: tenant.tenantId,
        eventType: "pix_created",
        status: normalizePaymentStatus(charge.status),
        paymentMethod: "pix",
        amountCents,
        billingCycle,
        chargeId: charge.txid,
        message: "PIX gerado e disponibilizado ao cliente.",
        metadata: { expiresIn: 86400, providerStatus: charge.status, purpose },
      });

      res.json({
        txid: charge.txid,
        copyPaste: charge.copyPaste,
        qrCodeDataUrl,
        status: charge.status,
        expiresIn: 86400,
        billingCycle,
      });
    } catch (err: any) {
      console.error("[checkout/pix]", err?.response?.data || err?.message || err);
      const raw = String(err?.message || "");
      if (auditTenantId) {
        await recordPaymentEvent(supabaseAdmin, {
          provider: "efi_pix",
          externalId: paymentEventKey([auditTenantId, Date.now(), auditPhase, "failed"]),
          tenantId: auditTenantId,
          eventType: "pix_failed",
          status: "failed",
          paymentMethod: "pix",
          amountCents: auditAmountCents,
          billingCycle: auditBillingCycle,
          errorCode: String(err?.response?.status || err?.code || "pix_error"),
          message: safeErrorMessage(err, "Erro ao gerar PIX."),
          metadata: { phase: auditPhase },
        });
      }
      const tlsHang =
        /socket hang up|ECONNRESET|ECONNREFUSED|certificate|pfx|pkcs/i.test(raw);
      res.status(500).json({
        error: tlsHang
          ? "Falha na conexão com a Efí (certificado/TLS). Tente novamente em instantes."
          : safeErrorMessage(err, "Erro ao gerar PIX."),
      });
    }
  });

  app.get("/api/v1/checkout/efi/pix/:txid/status", async (req: Request, res: Response) => {
    let auditTenantId: string | null = null;
    let auditTxid = String(req.params.txid || "").trim();
    try {
      const tenant = await resolveTenantFromAuth(supabaseAdmin, req);
      if (!tenant) return res.status(401).json({ error: "Não autorizado" });
      auditTenantId = tenant.tenantId;

      const txid = String(req.params.txid || "").trim();
      auditTxid = txid;
      if (!txid) return res.status(400).json({ error: "txid obrigatório" });

      const { data: subRow } = await supabaseAdmin
        .from("subscriptions")
        .select("efi_pix_txid, billing_cycle, pending_billing_cycle")
        .eq("id", tenant.tenantId)
        .maybeSingle();

      if (!subRow?.efi_pix_txid || String(subRow.efi_pix_txid) !== txid) {
        return res.status(403).json({ error: "Cobrança não pertence a esta conta." });
      }

      const billingCycle = normalizeBillingCycle(subRow.pending_billing_cycle || subRow.billing_cycle);
      const amountCents = await resolvePremiumOnboardingAmountCents(
        supabaseAdmin,
        tenant.tenantId,
        billingCycle
      );

      if (txid.startsWith("pay_")) {
        const payment = await asaasGetPayment(txid);
        if (payment.billingType !== "PIX") return res.status(400).json({ error: "Esta cobrança não é Pix." });
        const confirmed = await confirmAsaasSubscriptionPayment(supabaseAdmin, payment, tenant.tenantId);
        const qr = !confirmed.paid && !payment.deleted && payment.status === "PENDING" ? await asaasGetPixQrCode(txid) : null;
        return res.json({ paid: confirmed.paid, active: confirmed.paid,
          status: confirmed.paid ? "CONCLUIDA" : qr && qr.expiresIn > 0 ? "ATIVA" : "EXPIRADA" });
      }

      if (txid.startsWith("pi_") && hasStripeConfigured()) {
        const pi = await stripeGetPaymentIntent(txid);
        const mappedStatus = pi.paid ? "CONCLUIDA" : pi.cancelled || !pi.reusable ? "EXPIRADA" : "ATIVA";
        const normalizedStatus = normalizePaymentStatus(mappedStatus);

        await recordPaymentEvent(supabaseAdmin, {
          provider: "stripe_pix",
          externalId: paymentEventKey([txid, "status", normalizedStatus]),
          tenantId: tenant.tenantId,
          eventType: pi.paid ? "payment_confirmed" : "pix_status_checked",
          status: normalizedStatus,
          paymentMethod: "pix",
          amountCents,
          billingCycle,
          chargeId: txid,
          message: pi.paid ? "Pagamento PIX Stripe confirmado." : "Status do PIX Stripe consultado.",
          metadata: { providerStatus: pi.status },
        });

        if (pi.paid) {
          await activateTenantSubscription(supabaseAdmin, tenant.tenantId, {
            chargeId: `pix:${txid}`,
            provider: "stripe_pix",
            billingCycle,
          });
          return res.json({ status: "CONCLUIDA", paid: true, active: true });
        }

        return res.json({ status: mappedStatus, paid: false, active: false });
      }

      const pixEnv = resolveEfiPixEnv();
      if (!pixEnv) return res.status(503).json({ error: "PIX não configurado." });

      const cob = await efiPixGetCob(pixEnv, txid);
      if (cob.paid) {
        await confirmEfiPixSubscriptionPayment(supabaseAdmin,txid,{expectedTenantId:tenant.tenantId,source:'checkout_polling',verifyBank:async()=>cob});
        return res.json({ status:cob.status,paid:true,active:true });
      }
      const normalizedStatus = normalizePaymentStatus(cob.status);
      await recordPaymentEvent(supabaseAdmin, {
        provider: "efi_pix",
        externalId: paymentEventKey([txid, "status", normalizedStatus]),
        tenantId: tenant.tenantId,
        eventType: cob.paid ? "payment_confirmed" : "pix_status_checked",
        status: normalizedStatus,
        paymentMethod: "pix",
        amountCents,
        billingCycle,
        chargeId: txid,
        message: cob.paid ? "Pagamento PIX confirmado." : "Status do PIX consultado.",
        metadata: { providerStatus: cob.status },
      });

      res.json({ status: cob.status, paid: false, active: false });
    } catch (err: any) {
      console.error("[checkout/pix/status]", err?.message || err);
      if (auditTenantId && auditTxid) {
        await recordPaymentEvent(supabaseAdmin, {
          provider: "efi_pix",
          externalId: paymentEventKey([auditTxid, Date.now(), "status_failed"]),
          tenantId: auditTenantId,
          eventType: "pix_status_failed",
          status: "failed",
          paymentMethod: "pix",
          chargeId: auditTxid,
          errorCode: String(err?.response?.status || err?.code || "status_error"),
          message: safeErrorMessage(err, "Erro ao consultar PIX."),
        });
      }
      res.status(500).json({ error: safeErrorMessage(err, "Erro ao consultar PIX.") });
    }
  });

  app.post("/api/v1/checkout/efi/card", checkoutRateLimit, async (req: Request, res: Response) => {
    let auditTenantId: string | null = null;
    let auditBillingCycle: BillingCycle = "monthly";
    let auditAmountCents: number | null = null;
    try {
      const tenant = await resolveTenantFromAuth(supabaseAdmin, req, req.body?.tenantId);
      if (!tenant) return res.status(401).json({ error: "Não autorizado" });
      auditTenantId = tenant.tenantId;

      const isPilotTester = isPilotCheckoutTenant(tenant.tenantId, tenant.email);
      const isAsaas = isPilotTester;
      if (isAsaas && !hasAsaasConfigured()) return res.status(503).json({ error: "Asaas não configurado." });

      if (!EFI_CARD_CHECKOUT_ENABLED && !isAsaas) {
        return res.status(403).json({
          error: "Pagamento com cartão está desativado. Utilize PIX para ativar sua assinatura.",
          suggestPix: true,
        });
      }

      const efi = isAsaas ? null : resolveEfiEnv();
      if (!isAsaas && !efi) return res.status(503).json({ error: "EFI não configurado." });

      const purpose = String(req.body?.purpose || "onboarding").toLowerCase();
      const billingCycle: BillingCycle = normalizeBillingCycle(req.body?.billingCycle);
      auditBillingCycle = billingCycle;
      const pending = await assertPendingSubscription(supabaseAdmin, tenant.tenantId, purpose);
      if (pending.ok === false) {
        if (pending.error === "already_active") {
          return res.json({
            alreadyActive: true,
            message: "Assinatura já está ativa. Acesse o painel.",
          });
        }
        return res.status(pending.status).json({ error: pending.error });
      }

      const paymentToken = String(req.body?.payment_token || "").trim();
      if (!isAsaas && !paymentToken) {
        return res.status(400).json({ error: "payment_token obrigatório." });
      }

      const customer = req.body?.customer || {};
      const billing = req.body?.billing_address || req.body?.billingAddress || {};
      const registered = isAsaas && customer.useRegisteredBilling === true
        ? await loadAsaasBillingProfile(supabaseAdmin, tenant.tenantId) : null;

      const cpf = String(customer.cpf || registered?.cpf || "").replace(/\D/g, "");
      if (cpf.length !== 11) {
        return res.status(400).json({ error: "CPF do titular inválido (11 dígitos)." });
      }

      const zipcode = String(billing.zipcode || registered?.postalCode || "").replace(/\D/g, "");
      const addressNumber = String(billing.number || registered?.addressNumber || '').trim();
      if (zipcode.length !== 8) {
        return res.status(400).json({ error: "CEP inválido." });
      }

      const { data: profile } = await supabaseAdmin
        .from("perfil_lider")
        .select("nome_terreiro, cargo, email")
        .eq("id", tenant.tenantId)
        .maybeSingle();

      const nome = String(customer.name || profile?.cargo || profile?.nome_terreiro || "Cliente").trim();
      const email = String(customer.email || profile?.email || tenant.email).trim();

      const cleanPhone = (val: any) => String(val || "").replace(/\D/g, "");
      const rawPhone = cleanPhone(customer.phone_number || customer.phone || registered?.phone);
      const localPhone = rawPhone.startsWith("55") && rawPhone.length > 11 ? rawPhone.slice(2) : rawPhone;
      const phone = localPhone;

      const amountCents = await resolvePremiumOnboardingAmountCents(
        supabaseAdmin,
        tenant.tenantId,
        billingCycle
      );
      auditAmountCents = amountCents;

      if (isAsaas) {
        const card = req.body?.card;
        if (!card || !card.number || !card.expiryMonth || !card.expiryYear || !card.ccv) {
          return res.status(400).json({ error: "Dados do cartão incompletos para processamento." });
        }

        const remoteIp = resolveClientIp(req);
        if (!remoteIp || remoteIp === "127.0.0.1" || remoteIp === "::1") return res.status(400).json({ error: "Não foi possível validar o IP do pagador." });
        if (!/^\d{10,11}$/.test(phone) || !addressNumber) return res.status(400).json({ error: "Complete o telefone e o número do endereço nos dados de cobrança." });
        await recordPaymentEvent(supabaseAdmin, {
          provider: "asaas_card",
          externalId: paymentEventKey([tenant.tenantId, Date.now(), "requested"]),
          tenantId: tenant.tenantId,
          eventType: "card_requested",
          status: "processing",
          paymentMethod: "card",
          amountCents,
          billingCycle,
          message: "Tentativa de pagamento no cartão iniciada via Asaas.",
          metadata: { purpose },
        });

        const { customerId, error: custError } = await asaasFindOrCreateCustomer({
          name: nome,
          email,
          cpfCnpj: cpf,
          phone,
        });

        if (custError || !customerId) {
          return res.status(400).json({ error: custError || "Erro ao registrar pagador no gateway." });
        }

        const requestId = String(req.body?.requestId || '');
        if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(requestId)) {
          return res.status(400).json({ error: 'Atualize a página para iniciar uma tentativa segura de pagamento.' });
        }
        const reference = asaasCheckoutReference(tenant.tenantId, billingCycle, amountCents, requestId);
        const { error: reserveError } = await supabaseAdmin.from('asaas_checkout_attempts').insert({
          request_id: requestId, tenant_id: tenant.tenantId, external_reference: reference,
        });
        if (reserveError) {
          if (reserveError.code !== '23505') throw new Error('Não foi possível iniciar o pagamento com segurança.');
          const { data: attempt, error } = await supabaseAdmin.from('asaas_checkout_attempts')
            .select('tenant_id, external_reference, charge_id').eq('request_id', requestId).single();
          if (error || attempt?.tenant_id !== tenant.tenantId || attempt.external_reference !== reference) {
            return res.status(409).json({ error: 'Esta tentativa não corresponde aos dados atuais do pagamento.' });
          }
          const prior = attempt.charge_id ? await asaasGetPayment(attempt.charge_id) : await asaasFindPaymentByReference(reference);
          if (!prior) return res.status(409).json({ error: 'A tentativa anterior está sendo verificada. Aguarde antes de tentar novamente.' });
          if (!attempt.charge_id) {
            const { error: recoveryError } = await supabaseAdmin.from('asaas_checkout_attempts')
              .update({ charge_id: prior.id }).eq('request_id', requestId);
            if (recoveryError) throw new Error('Não foi possível recuperar a referência do pagamento. Tente verificar novamente.');
          }
          const confirmation = await confirmAsaasSubscriptionPayment(supabaseAdmin, prior, tenant.tenantId);
          return res.json({ active: confirmation.paid, chargeId: prior.id, status: prior.status,
            message: confirmation.paid ? 'Pagamento confirmado! Sua assinatura foi ativada.' : 'Pagamento em análise no Asaas. Aguarde a confirmação, sem repetir a cobrança.' });
        }
        const asaasResult = await asaasProcessCardPayment({
          customerId,
          value: amountCents / 100,
          description: `Assinatura AxéCloud - Plano Premium (${billingCycle === "annual" ? "Anual" : "Mensal"})`,
          card,
          holderInfo: {
            name: card.holderName || nome,
            email,
            cpfCnpj: cpf,
            postalCode: zipcode,
            addressNumber,
            phone,
          },
          cycle: billingCycle,
          remoteIp,
          externalReference: reference,
        });

        if (!asaasResult.ok) {
          await supabaseAdmin.from('asaas_checkout_attempts').delete().eq('request_id', requestId);
          return res.status(400).json({ error: asaasResult.error || "Pagamento recusado pela operadora do cartão." });
        }

        const { error: attemptError } = await supabaseAdmin.from('asaas_checkout_attempts')
          .update({ charge_id: asaasResult.chargeId }).eq('request_id', requestId);
        if (attemptError) throw new Error('Pagamento enviado ao Asaas. Aguarde a confirmação antes de tentar novamente.');
        const saved = await updateSubscriptionResilient(supabaseAdmin, tenant.tenantId, {
          efi_charge_id: `asaas:${asaasResult.chargeId}`, payment_provider: "asaas_card",
          pending_billing_cycle: billingCycle, updated_at: new Date().toISOString() });
        if (saved.error) throw saved.error;
        // Re-read the official payment and apply it atomically, shared with the webhook.
        const confirmation = await confirmAsaasSubscriptionPayment(supabaseAdmin,
          await asaasGetPayment(asaasResult.chargeId!), tenant.tenantId);
        asaasResult.active = confirmation.paid;

        await recordPaymentEvent(supabaseAdmin, {
          provider: "asaas_card",
          externalId: paymentEventKey([asaasResult.chargeId || tenant.tenantId, "created"]),
          tenantId: tenant.tenantId,
          eventType: "card_created",
          status: asaasResult.active ? "paid" : "pending",
          paymentMethod: "card",
          amountCents,
          billingCycle,
          message: asaasResult.active ? "Pagamento no cartão aprovado com sucesso via Asaas." : "Aguardando confirmação do pagamento no cartão.",
          metadata: { purpose, chargeId: asaasResult.chargeId, status: asaasResult.status },
        });

        return res.json({
          active: asaasResult.active,
          chargeId: asaasResult.chargeId,
          status: asaasResult.status,
          invoiceUrl: asaasResult.invoiceUrl,
          message: asaasResult.active ? "Pagamento aprovado com sucesso! Sua assinatura foi ativada." : "Cobrança gerada com sucesso.",
        });
      }
      await recordPaymentEvent(supabaseAdmin, {
        provider: "efi_card",
        externalId: paymentEventKey([tenant.tenantId, Date.now(), "requested"]),
        tenantId: tenant.tenantId,
        eventType: "card_requested",
        status: "processing",
        paymentMethod: "card",
        amountCents,
        billingCycle,
        message: "Tentativa de pagamento no cartão iniciada.",
        metadata: { purpose },
      });
      const result = await efiCreateCardSubscriptionOneStep(efi, {
        tenantId: tenant.tenantId,
        email,
        nome,
        cpf,
        phoneNumber: String(customer.phone_number || customer.phone || ""),
        paymentToken,
        amountCents,
        billingCycle,
        notificationUrl: efiNotificationUrl(),
        billingAddress: {
          street: String(billing.street || "").trim(),
          number: String(billing.number || "S/N").trim(),
          neighborhood: String(billing.neighborhood || "").trim(),
          zipcode,
          city: String(billing.city || "").trim(),
          state: String(billing.state || "").trim(),
          complement: String(billing.complement || "").trim(),
        },
      });

      await supabaseAdmin
        .from("subscriptions")
        .update({
          efi_subscription_id: String(result.subscriptionId),
          efi_charge_id: result.chargeId ? String(result.chargeId) : null,
          payment_provider: "efi_card",
          pending_billing_cycle: billingCycle,
          updated_at: new Date().toISOString(),
        })
        .eq("id", tenant.tenantId);

      let active = result.status.toLowerCase() === "active";

      if (result.chargeId) {
        const charge = await efiGetCharge(efi, result.chargeId);
        if (charge.paid) active = true;
      }

      if (!active) {
        const sub = await efiGetSubscription(efi, result.subscriptionId);
        active = sub.active;
      }

      if (active) {
        await activateTenantSubscription(supabaseAdmin, tenant.tenantId, {
          chargeId: result.chargeId,
          provider: "efi_card",
          billingCycle,
        });
      }

      await recordPaymentEvent(supabaseAdmin, {
        provider: "efi_card",
        externalId: paymentEventKey([result.chargeId || result.subscriptionId, "created"]),
        tenantId: tenant.tenantId,
        eventType: "card_created",
        status: normalizePaymentStatus(result.status),
        paymentMethod: "card",
        amountCents,
        billingCycle,
        chargeId: result.chargeId || result.subscriptionId,
        message: "Cobrança no cartão criada.",
        metadata: { providerStatus: result.status, subscriptionId: result.subscriptionId },
      });
      if (active) {
        await recordPaymentEvent(supabaseAdmin, {
          provider: "efi_card",
          externalId: paymentEventKey([result.chargeId || result.subscriptionId, "paid"]),
          tenantId: tenant.tenantId,
          eventType: "payment_confirmed",
          status: "paid",
          paymentMethod: "card",
          amountCents,
          billingCycle,
          chargeId: result.chargeId || result.subscriptionId,
          message: "Pagamento no cartão confirmado.",
          metadata: { providerStatus: result.status, subscriptionId: result.subscriptionId },
        });
      }

      res.json({
        subscriptionId: result.subscriptionId,
        chargeId: result.chargeId,
        status: result.status,
        active,
      });
    } catch (err: unknown) {
      console.error("[checkout/card]", (err as { response?: { data?: unknown } })?.response?.data || err);
      const httpStatus = (err as { response?: { status?: number } })?.response?.status;
      if (auditTenantId) {
        await recordPaymentEvent(supabaseAdmin, {
          provider: "efi_card",
          externalId: paymentEventKey([auditTenantId, Date.now(), "failed"]),
          tenantId: auditTenantId,
          eventType: "card_failed",
          status: "failed",
          paymentMethod: "card",
          amountCents: auditAmountCents,
          billingCycle: auditBillingCycle,
          errorCode: String(httpStatus || (err as any)?.code || "card_error"),
          message: safeErrorMessage(err, "Erro ao processar cartão."),
        });
      }
      const status =
        httpStatus === 400 || httpStatus === 422 || httpStatus === 412 ? 400 : 500;
      const suggestPix = isEfiCardProcessingFailure(err, { httpStatus });
      res.status(status).json({
        error: suggestPix ? EFI_CARD_PIX_FALLBACK_MESSAGE : safeErrorMessage(err, "Erro ao processar cartão."),
        suggestPix,
      });
    }
  });

  app.get('/api/v1/checkout/asaas/card/:chargeId/status', apiReadRateLimit, async (req: Request, res: Response) => {
    try {
      const tenant = await resolveTenantFromAuth(supabaseAdmin, req);
      if (!tenant) return res.status(401).json({ error: 'Não autorizado' });
      const id = String(req.params.chargeId || '');
      if (!/^pay_[A-Za-z0-9_]+$/.test(id)) return res.status(400).json({ error: 'Cobrança inválida.' });
      const { data: attempt, error } = await supabaseAdmin.from('asaas_checkout_attempts')
        .select('request_id').eq('tenant_id', tenant.tenantId).eq('charge_id', id).maybeSingle();
      if (error) return res.status(503).json({ error: 'Não foi possível consultar a tentativa de pagamento.' });
      if (!attempt) return res.status(403).json({ error: 'Cobrança não pertence a esta conta.' });
      const payment = await asaasGetPayment(id);
      if (payment.billingType !== 'CREDIT_CARD') return res.status(400).json({ error: 'Esta cobrança não é de cartão.' });
      const confirmed = await confirmAsaasSubscriptionPayment(supabaseAdmin, payment, tenant.tenantId);
      return res.json({ paid: confirmed.paid, status: payment.deleted ? 'CANCELLED' : payment.status });
    } catch {
      return res.status(503).json({ error: 'Não foi possível confirmar o cartão no Asaas. Tente novamente.' });
    }
  });
}
