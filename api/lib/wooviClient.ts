const DEFAULT_WOOVI_BASE_URL = "https://api.woovi.com/api/v1";

export function resolveWooviAppId(): string {
  return String(process.env.WOOVI_APP_ID || "").trim();
}

export function resolveWooviBaseUrl(): string {
  return String(process.env.WOOVI_BASE_URL || DEFAULT_WOOVI_BASE_URL)
    .trim()
    .replace(/\/+$/, "");
}

export function resolveWooviWebhookSecret(): string {
  return String(process.env.WOOVI_WEBHOOK_SECRET || "").trim();
}

export function resolveWooviPixFeeCents(): number {
  const raw = Number(process.env.WOOVI_PIX_FEE_CENTS || 85);
  return Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : 85;
}

export function resolveWooviWithdrawFeeCents(): number {
  const raw = Number(process.env.WOOVI_WITHDRAW_FEE_CENTS || 100);
  return Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : 100;
}

export function hasWooviConfigured(): boolean {
  return resolveWooviAppId().length >= 16;
}

async function wooviRequest<T = any>(
  endpoint: string,
  method: "GET" | "POST" | "DELETE" = "GET",
  body?: Record<string, unknown>
): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const appId = resolveWooviAppId();
  if (!appId) {
    throw new Error("WOOVI_APP_ID não configurado no servidor.");
  }

  const url = `${resolveWooviBaseUrl()}${endpoint.startsWith("/") ? "" : "/"}${endpoint}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: appId,
      Accept: "application/json",
      ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
    },
    ...(method === "POST" ? { body: JSON.stringify(body || {}) } : {}),
  });

  const text = await res.text();
  let data: any = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { ok: res.ok, status: res.status, data };
}

export async function wooviEnsureSubaccount(params: {
  name: string;
  pixKey: string;
}): Promise<{ ok: boolean; pixKey: string; error?: string }> {
  const res = await wooviRequest<{ subAccount?: { pixKey?: string; name?: string } }>(
    "/subaccount",
    "POST",
    {
      name: params.name.trim().slice(0, 80) || "Terreiro AxéCloud",
      pixKey: params.pixKey.trim(),
    }
  );

  if (!res.ok) {
    return {
      ok: false,
      pixKey: params.pixKey,
      error: res.data?.error || "Não foi possível registrar a subconta na Woovi.",
    };
  }
  return {
    ok: true,
    pixKey: String(res.data?.subAccount?.pixKey || params.pixKey).trim(),
  };
}

export async function wooviCreateSplitCharge(params: {
  correlationID: string;
  valueCents: number;
  comment: string;
  subaccountPixKey: string;
  splitValueCents: number;
  expiresInSeconds?: number;
}): Promise<{
  correlationID: string;
  brCode: string;
  status: string;
  feeCents: number;
}> {
  const payload: Record<string, unknown> = {
    correlationID: params.correlationID,
    value: params.valueCents,
    comment: params.comment.slice(0, 140),
    expiresIn: params.expiresInSeconds || 86400 * 3,
    splits: [
      {
        pixKey: params.subaccountPixKey,
        value: params.splitValueCents,
        splitType: "SPLIT_SUB_ACCOUNT",
      },
    ],
  };

  const res = await wooviRequest<{
    brCode?: string;
    charge?: {
      correlationID?: string;
      brCode?: string;
      status?: string;
      fee?: number;
    };
  }>("/charge", "POST", payload);

  const brCode = String(res.data?.brCode || res.data?.charge?.brCode || "").trim();
  if (!res.ok || !brCode) {
    throw new Error(res.data?.error || "Woovi: falha ao criar cobrança Pix com split.");
  }

  return {
    correlationID: String(res.data?.charge?.correlationID || params.correlationID),
    brCode,
    status: String(res.data?.charge?.status || "ACTIVE"),
    feeCents: Number(res.data?.charge?.fee || 0),
  };
}

export type WooviChargeInfo = {
  correlationID: string;
  transactionID: string;
  status: string;
  paid: boolean;
  expired: boolean;
  valueCents: number;
  paidAt: string;
  brCode: string;
  endToEndId: string;
  raw: any;
};

export async function wooviGetCharge(correlationID: string): Promise<WooviChargeInfo> {
  const res = await wooviRequest<{ charge?: any }>(
    `/charge/${encodeURIComponent(correlationID)}`,
    "GET"
  );
  if (!res.ok || !res.data?.charge) {
    throw new Error(res.data?.error || "Cobrança não encontrada na Woovi.");
  }

  const c = res.data.charge;
  const status = String(c.status || "").toUpperCase();
  const paid = status === "COMPLETED";
  const expired = status === "EXPIRED";
  const pixNode = c.paymentMethods?.pix || c.pix || {};
  const brCode = String(c.brCode || pixNode.brCode || "").trim();
  const transactionID = String(c.transactionID || pixNode.txId || c.identifier || "").trim();
  const endToEndId = String(
    c.pix?.endToEndId ||
      pixNode.endToEndId ||
      (Array.isArray(c.payer?.pix) ? c.payer.pix[0]?.endToEndId : "") ||
      transactionID
  ).trim();

  return {
    correlationID: String(c.correlationID || correlationID),
    transactionID,
    status,
    paid,
    expired,
    valueCents: Number(c.value || 0),
    paidAt: String(c.paidAt || c.updatedAt || new Date().toISOString()),
    brCode,
    endToEndId,
    raw: c,
  };
}

export async function wooviWithdrawSubaccount(pixKey: string): Promise<{
  ok: boolean;
  status?: string;
  amountCents?: number;
  error?: string;
  raw?: any;
}> {
  const res = await wooviRequest<{
    withdraw?: { status?: string; value?: number };
    transaction?: { status?: string; value?: number };
  }>(`/subaccount/${encodeURIComponent(pixKey)}/withdraw`, "POST", {});

  if (!res.ok) {
    return {
      ok: false,
      error: res.data?.error || "Falha ao executar saque automático da subconta Woovi.",
      raw: res.data,
    };
  }

  return {
    ok: true,
    status: String(res.data?.withdraw?.status || res.data?.transaction?.status || "CONFIRMED"),
    amountCents: Number(res.data?.withdraw?.value || res.data?.transaction?.value || 0),
    raw: res.data,
  };
}

export async function wooviEnsureWebhook(params: {
  name: string;
  url: string;
  authorization: string;
  event?: string;
}): Promise<{ ok: boolean; created: boolean; id?: string; error?: string }> {
  const event = params.event || "OPENPIX:CHARGE_COMPLETED";
  const list = await wooviRequest<{ webhooks?: Array<{ id?: string; url?: string; event?: string; isActive?: boolean }> }>(
    "/webhook",
    "GET"
  );
  if (list.ok && Array.isArray(list.data?.webhooks)) {
    const existing = list.data.webhooks.find(
      (w) => w.url === params.url && w.event === event && w.isActive !== false
    );
    if (existing?.id) {
      return { ok: true, created: false, id: existing.id };
    }
  }

  const created = await wooviRequest<{ webhook?: { id?: string } }>("/webhook", "POST", {
    webhook: {
      name: params.name,
      event,
      url: params.url,
      authorization: params.authorization,
      isActive: true,
    },
  });

  if (!created.ok) {
    return {
      ok: false,
      created: false,
      error: created.data?.error || "Não foi possível registrar webhook na Woovi.",
    };
  }
  return { ok: true, created: true, id: created.data?.webhook?.id };
}
