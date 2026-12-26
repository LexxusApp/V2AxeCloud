const STRIPE_API_BASE = "https://api.stripe.com/v1";

let cachedProductId: string | null = null;

export function resolveStripeSecretKey(): string {
  return String(process.env.STRIPE_SECRET_KEY || "").trim();
}

export function resolveStripePublishableKey(): string {
  return String(process.env.STRIPE_PUBLISHABLE_KEY || "").trim();
}

export function hasStripeConfigured(): boolean {
  const sk = resolveStripeSecretKey();
  const pk = resolveStripePublishableKey();
  return sk.startsWith("sk_") && pk.startsWith("pk_");
}

function encodeForm(params: Record<string, string | number | undefined | null>): string {
  const body = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && val !== null && val !== "") {
      body.append(key, String(val));
    }
  }
  return body.toString();
}

async function stripeRequest<T = any>(
  endpoint: string,
  method: "GET" | "POST" = "GET",
  params?: Record<string, string | number | undefined | null>
): Promise<{ ok: boolean; status: number; data: T & { error?: { message?: string; code?: string } } }> {
  const secretKey = resolveStripeSecretKey();
  if (!secretKey) {
    throw new Error("STRIPE_SECRET_KEY não configurada no servidor.");
  }

  const url = `${STRIPE_API_BASE}${endpoint.startsWith("/") ? "" : "/"}${endpoint}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secretKey}`,
  };
  let body: string | undefined;

  if (method === "POST") {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = encodeForm(params || {});
  }

  const res = await fetch(url, { method, headers, body });
  const text = await res.text();
  let data: any = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }

  return { ok: res.ok, status: res.status, data };
}

export async function stripeFindOrCreateCustomer(params: {
  tenantId: string;
  email: string;
  name: string;
}): Promise<{ customerId: string | null; error?: string }> {
  const email = params.email.trim().toLowerCase();
  if (email) {
    const search = await stripeRequest<{ data?: Array<{ id: string }> }>(
      `/customers?email=${encodeURIComponent(email)}&limit=1`
    );
    if (search.ok && search.data?.data?.[0]?.id) {
      return { customerId: search.data.data[0].id };
    }
  }

  const created = await stripeRequest<{ id?: string }>("/customers", "POST", {
    email: email || undefined,
    name: params.name.trim() || "Cliente AxéCloud",
    "metadata[tenantId]": params.tenantId,
  });

  if (!created.ok || !created.data?.id) {
    return {
      customerId: null,
      error: created.data?.error?.message || "Não foi possível registrar cliente na Stripe.",
    };
  }
  return { customerId: created.data.id };
}

async function stripeEnsurePremiumProduct(): Promise<string> {
  if (cachedProductId) return cachedProductId;

  const list = await stripeRequest<{ data?: Array<{ id: string; name?: string }> }>(
    "/products?active=true&limit=20"
  );
  const existing = list.data?.data?.find(
    (p) => p.name === "AxéCloud Premium" || p.id.startsWith("prod_")
  );
  if (existing?.id && existing.name === "AxéCloud Premium") {
    cachedProductId = existing.id;
    return existing.id;
  }

  const created = await stripeRequest<{ id?: string }>("/products", "POST", {
    name: "AxéCloud Premium",
    description: "Assinatura AxéCloud — Gestão completa do terreiro",
  });
  if (!created.ok || !created.data?.id) {
    throw new Error(created.data?.error?.message || "Erro ao preparar produto na Stripe.");
  }
  cachedProductId = created.data.id;
  return created.data.id;
}

export async function stripeCreateCardSubscription(params: {
  customerId: string;
  paymentMethodId: string;
  amountCents: number;
  billingCycle: "monthly" | "annual";
  description: string;
  tenantId: string;
}): Promise<{
  ok: boolean;
  active?: boolean;
  requiresAction?: boolean;
  clientSecret?: string;
  subscriptionId?: string;
  chargeId?: string;
  status?: string;
  error?: string;
}> {
  const attach = await stripeRequest(`/payment_methods/${encodeURIComponent(params.paymentMethodId)}/attach`, "POST", {
    customer: params.customerId,
  });
  if (!attach.ok) {
    return {
      ok: false,
      error: attach.data?.error?.message || "Não foi possível validar o cartão na Stripe.",
    };
  }

  await stripeRequest(`/customers/${encodeURIComponent(params.customerId)}`, "POST", {
    "invoice_settings[default_payment_method]": params.paymentMethodId,
  });

  const productId = await stripeEnsurePremiumProduct();
  const sub = await stripeRequest<{
    id?: string;
    status?: string;
    latest_invoice?: {
      id?: string;
      payment_intent?: {
        id?: string;
        status?: string;
        client_secret?: string;
        last_payment_error?: { message?: string };
      };
    };
  }>("/subscriptions", "POST", {
    customer: params.customerId,
    default_payment_method: params.paymentMethodId,
    "items[0][price_data][currency]": "brl",
    "items[0][price_data][product]": productId,
    "items[0][price_data][unit_amount]": params.amountCents,
    "items[0][price_data][recurring][interval]": params.billingCycle === "annual" ? "year" : "month",
    payment_behavior: "default_incomplete",
    "payment_settings[save_default_payment_method]": "on_subscription",
    description: params.description,
    "metadata[tenantId]": params.tenantId,
    "metadata[billingCycle]": params.billingCycle,
    "expand[0]": "latest_invoice.payment_intent",
  });

  if (!sub.ok || !sub.data?.id) {
    return {
      ok: false,
      error: sub.data?.error?.message || "Erro ao criar assinatura na Stripe.",
    };
  }

  const pi = sub.data.latest_invoice?.payment_intent;
  const piStatus = String(pi?.status || "").toLowerCase();
  const subStatus = String(sub.data.status || "").toLowerCase();

  if (piStatus === "succeeded" || subStatus === "active") {
    return {
      ok: true,
      active: true,
      subscriptionId: sub.data.id,
      chargeId: pi?.id || sub.data.latest_invoice?.id || sub.data.id,
      status: pi?.status || sub.data.status || "succeeded",
    };
  }

  if (piStatus === "requires_action" && pi?.client_secret) {
    return {
      ok: true,
      active: false,
      requiresAction: true,
      clientSecret: pi.client_secret,
      subscriptionId: sub.data.id,
      chargeId: pi.id,
      status: pi.status,
    };
  }

  return {
    ok: false,
    error: pi?.last_payment_error?.message || "Pagamento recusado pela operadora do cartão.",
  };
}

export async function stripeCreatePixPaymentIntent(params: {
  customerId: string;
  amountCents: number;
  description: string;
  tenantId: string;
  billingCycle: "monthly" | "annual";
}): Promise<{
  id: string;
  status: string;
  copyPaste: string;
  expiresIn: number;
}> {
  const res = await stripeRequest<{
    id?: string;
    status?: string;
    next_action?: {
      pix_display_qr_code?: {
        data?: string;
        expires_at?: number;
      };
    };
  }>("/payment_intents", "POST", {
    amount: params.amountCents,
    currency: "brl",
    customer: params.customerId,
    "payment_method_types[0]": "pix",
    "payment_method_data[type]": "pix",
    description: params.description,
    confirm: "true",
    "metadata[tenantId]": params.tenantId,
    "metadata[billingCycle]": params.billingCycle,
  });

  const qr = res.data?.next_action?.pix_display_qr_code;
  if (!res.ok || !res.data?.id || !qr?.data) {
    throw new Error(res.data?.error?.message || "Stripe Pix: falha ao gerar QR Code.");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expiresIn = qr.expires_at && qr.expires_at > nowSec ? qr.expires_at - nowSec : 14400;

  return {
    id: res.data.id,
    status: String(res.data.status || "requires_action"),
    copyPaste: qr.data,
    expiresIn,
  };
}

export async function stripeGetPaymentIntent(paymentIntentId: string): Promise<{
  id: string;
  status: string;
  paid: boolean;
  cancelled: boolean;
  copyPaste: string | null;
  expiresIn: number;
  reusable: boolean;
  tenantId: string;
  billingCycle: string;
}> {
  const res = await stripeRequest<{
    id?: string;
    status?: string;
    metadata?: Record<string, string>;
    next_action?: {
      pix_display_qr_code?: {
        data?: string;
        expires_at?: number;
      };
    };
  }>(`/payment_intents/${encodeURIComponent(paymentIntentId)}`);

  if (!res.ok || !res.data?.id) {
    throw new Error(res.data?.error?.message || "Cobrança não encontrada na Stripe.");
  }

  const status = String(res.data.status || "").toLowerCase();
  const qr = res.data.next_action?.pix_display_qr_code;
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresIn = qr?.expires_at ? qr.expires_at - nowSec : 0;

  return {
    id: res.data.id,
    status,
    paid: status === "succeeded",
    cancelled: status === "canceled",
    copyPaste: qr?.data || null,
    expiresIn: expiresIn > 0 ? expiresIn : 0,
    reusable: status === "requires_action" && Boolean(qr?.data) && expiresIn > 30,
    tenantId: String(res.data.metadata?.tenantId || ""),
    billingCycle: String(res.data.metadata?.billingCycle || ""),
  };
}
