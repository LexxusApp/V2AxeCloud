export interface AsaasCardDetails {
  holderName: string;
  number: string;
  expiryMonth: string;
  expiryYear: string;
  ccv: string;
}

export interface AsaasHolderInfo {
  name: string;
  email: string;
  cpfCnpj: string;
  postalCode?: string;
  addressNumber?: string;
  phone?: string;
}

export interface AsaasPaymentResult {
  ok: boolean;
  active?: boolean;
  chargeId?: string;
  status?: string;
  invoiceUrl?: string;
  error?: string;
}

export function resolveAsaasApiKey(): string {
  const token = process.env.ASAAS_API_KEY || '';
  return token.trim();
}

export function resolveAsaasBaseUrl(): string {
  return (process.env.ASAAS_BASE_URL || 'https://api.asaas.com/v3').trim().replace(/\/+$/, '');
}

export function hasAsaasConfigured(): boolean {
  return Boolean(resolveAsaasApiKey());
}

async function asaasFetch(endpoint: string, options: RequestInit = {}): Promise<{ status: number; ok: boolean; data: any }> {
  const token = resolveAsaasApiKey();
  if (!token) throw new Error('Asaas não configurado.');
  const baseUrl = resolveAsaasBaseUrl();
  const url = `${baseUrl}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;

  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(90_000),
    headers: {
      'access_token': token,
      'User-Agent': 'AxeCloud/1.0',
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });

  const text = await res.text();
  let data: any = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }

  return { status: res.status, ok: res.ok, data };
}

export async function asaasFindOrCreateCustomer(params: {
  name: string;
  email: string;
  cpfCnpj: string;
  phone?: string;
}): Promise<{ customerId: string | null; error?: string }> {
  const email = (params.email || '').trim().toLowerCase();
  const cpfClean = (params.cpfCnpj || '').replace(/\D/g, '');

  if (email) {
    const search = await asaasFetch(`/customers?cpfCnpj=${encodeURIComponent(cpfClean)}`);
    if (!search.ok) return { customerId: null, error: 'Não foi possível consultar o pagador no Asaas.' };
    if (search.ok && search.data?.data?.length > 0) {
      const existing = search.data.data[0];
      // This checkout shows the charge in the app; do not trigger additional
      // provider messages when a user opens a payment dialog.
      if (!existing.notificationDisabled || (params.phone && !existing.mobilePhone)) {
        const updated = await asaasFetch(`/customers/${existing.id}`, {
          method: 'PUT',
          body: JSON.stringify({ notificationDisabled: true,
            ...(params.phone && !existing.mobilePhone ? { mobilePhone: params.phone } : {}) })
        });
        if (!updated.ok) return { customerId: null, error: 'Não foi possível preparar o cadastro do pagador.' };
      }
      return { customerId: existing.id };
    }
  }

  const create = await asaasFetch('/customers', {
    method: 'POST',
    body: JSON.stringify({
      name: params.name || 'Cliente AxéCloud',
      email: params.email,
      cpfCnpj: cpfClean || undefined,
      mobilePhone: params.phone || undefined,
      notificationDisabled: true
    })
  });

  if (!create.ok) {
    const msg = create.data?.errors?.[0]?.description || create.data?.message || 'Erro ao registrar cliente no gateway.';
    return { customerId: null, error: msg };
  }

  return { customerId: create.data.id };
}

export interface AsaasCustomerBilling {
  id: string;
  email?: string;
  cpfCnpj?: string;
  postalCode?: string;
  addressNumber?: string;
  phone?: string;
  mobilePhone?: string;
}

export async function asaasFindCustomerByEmail(email: string): Promise<AsaasCustomerBilling | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  const response = await asaasFetch(`/customers?email=${encodeURIComponent(normalized)}&limit=100`);
  if (!response.ok) throw new Error('Não foi possível consultar os dados de cobrança cadastrados.');
  const matches = (response.data?.data || []).filter((customer: AsaasCustomerBilling) =>
    String(customer.email || '').trim().toLowerCase() === normalized);
  // Do not choose an arbitrary payer when an email has multiple registrations.
  return matches.length === 1 ? matches[0] : null;
}

export async function asaasProcessCardPayment(params: {
  customerId: string;
  value: number;
  description: string;
  card: AsaasCardDetails;
  holderInfo: AsaasHolderInfo;
  cycle?: 'monthly' | 'annual';
  remoteIp: string;
  externalReference: string;
}): Promise<AsaasPaymentResult> {
  const today = new Date().toISOString().slice(0, 10);
  const cleanCardNumber = params.card.number.replace(/\D/g, '');
  const cleanCpf = params.holderInfo.cpfCnpj.replace(/\D/g, '');
  const cleanCep = (params.holderInfo.postalCode || '').replace(/\D/g, '');

  const payload = {
    customer: params.customerId,
    billingType: 'CREDIT_CARD',
    value: params.value,
    dueDate: today,
    description: params.description,
    remoteIp: params.remoteIp,
    externalReference: params.externalReference,
    creditCard: {
      holderName: params.card.holderName.trim(),
      number: cleanCardNumber,
      expiryMonth: params.card.expiryMonth.padStart(2, '0'),
      expiryYear: params.card.expiryYear.length === 2 ? `20${params.card.expiryYear}` : params.card.expiryYear,
      ccv: params.card.ccv.trim()
    },
    creditCardHolderInfo: {
      name: params.holderInfo.name.trim(),
      email: params.holderInfo.email.trim(),
      cpfCnpj: cleanCpf,
      postalCode: cleanCep,
      addressNumber: (params.holderInfo.addressNumber || '').trim(),
      phone: params.holderInfo.phone,
      mobilePhone: params.holderInfo.phone
    }
  };

  const res = await asaasFetch('/payments', {
    method: 'POST',
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    if (res.status >= 500 || res.status === 408) {
      throw new Error('O Asaas ainda não confirmou esta tentativa. Aguarde a verificação antes de tentar novamente.');
    }
    const errorMsg = res.data?.errors?.[0]?.description || res.data?.message || 'Pagamento recusado pela operadora de cartão.';
    return {
      ok: false,
      active: false,
      error: errorMsg
    };
  }

  const paymentData = res.data;
  const status = String(paymentData.status || '').toUpperCase();
  const confirmed = isAsaasPaymentPaid(status);

  return {
    ok: true,
    active: confirmed,
    chargeId: paymentData.id,
    status: paymentData.status,
    invoiceUrl: paymentData.invoiceUrl
  };
}

export function isAsaasPaymentPaid(status: unknown): boolean {
  return ['CONFIRMED', 'RECEIVED'].includes(String(status || '').toUpperCase());
}

export interface AsaasPayment {
  id: string;
  status: string;
  billingType: string;
  value: number;
  externalReference?: string;
  deleted?: boolean;
}

export async function asaasGetPayment(id: string): Promise<AsaasPayment> {
  if (!/^pay_[A-Za-z0-9_]+$/.test(id)) throw new Error('Referência Asaas inválida.');
  const result = await asaasFetch(`/payments/${id}`);
  if (!result.ok || !result.data?.id) throw new Error('Não foi possível consultar a cobrança no Asaas.');
  return result.data;
}

export async function asaasFindPaymentByReference(reference: string): Promise<AsaasPayment | null> {
  const result = await asaasFetch(`/payments?externalReference=${encodeURIComponent(reference)}&limit=2`);
  if (!result.ok) throw new Error('Não foi possível verificar a tentativa anterior no Asaas.');
  return result.data?.data?.[0] || null;
}

export async function asaasGetPixQrCode(id: string) {
  const result = await asaasFetch(`/payments/${encodeURIComponent(id)}/pixQrCode`);
  if (!result.ok || !result.data?.payload) throw new Error(result.data?.errors?.[0]?.description || 'Não foi possível gerar o QR Code Pix no Asaas.');
  const date = String(result.data.expirationDate || '').replace(' ', 'T');
  const expiresAt = Date.parse(date + (/(?:Z|[+-]\d{2}:?\d{2})$/.test(date) ? '' : '-03:00'));
  return {
    copyPaste: String(result.data.payload),
    expiresIn: Number.isFinite(expiresAt) ? Math.max(0, Math.floor((expiresAt - Date.now()) / 1000)) : 86400,
  };
}

export async function asaasCreatePixPayment(params: {
  customerId: string; value: number; description: string; externalReference: string;
}): Promise<AsaasPayment> {
  const result = await asaasFetch('/payments', {
    method: 'POST',
    body: JSON.stringify({ customer: params.customerId, billingType: 'PIX', value: params.value,
      dueDate: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }),
      description: params.description, externalReference: params.externalReference }),
  });
  if (!result.ok || !result.data?.id) throw new Error(result.data?.errors?.[0]?.description || 'Não foi possível criar a cobrança Pix no Asaas.');
  return result.data;
}
