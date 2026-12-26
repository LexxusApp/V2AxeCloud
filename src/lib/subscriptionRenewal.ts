export type RenewalCycle = 'monthly' | 'annual';
export type RenewalCharge = { txid: string; copyPaste: string; qrCodeDataUrl: string | null; status: string };
export type RenewalRequest = (path: string, init?: RequestInit) => Promise<Response>;

export class RenewalSessionError extends Error {
  constructor() { super('Sua sessão expirou. Entre novamente para renovar a assinatura.'); }
}

export async function renewalJson(request: RenewalRequest, path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await request(path, { cache: 'no-store', ...init });
  if (response.status === 401) throw new RenewalSessionError();
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(response.status>=500?'O serviço de pagamento está indisponível no momento. Tente novamente em instantes.':typeof body?.error === 'string' ? body.error : 'Não foi possível consultar o pagamento. Tente novamente.');
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('O serviço de pagamento retornou uma resposta incompleta. Tente novamente.');
  return body;
}

export function parseRenewalCharge(body: Record<string, unknown>, cycle: RenewalCycle): RenewalCharge {
  if (typeof body.txid !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(body.txid)
    || typeof body.copyPaste !== 'string' || body.copyPaste.length < 30 || body.copyPaste.length > 2048
    || body.billingCycle !== cycle) throw new Error('O Pix retornou dados incompletos. Tente consultar a cobrança novamente.');
  return { txid: body.txid, copyPaste: body.copyPaste, status: String(body.status || 'ATIVA'),
    qrCodeDataUrl: typeof body.qrCodeDataUrl === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(body.qrCodeDataUrl)
      && body.qrCodeDataUrl.length < 1_000_000 ? body.qrCodeDataUrl : null };
}

export async function renewalAccessActive(request: RenewalRequest, tenant: string): Promise<boolean> {
  const result = await renewalJson(request, '/api/v1/onboarding/status?tenantId=' + encodeURIComponent(tenant));
  if (typeof result.active !== 'boolean') throw new Error('Não foi possível confirmar a situação da assinatura.');
  return result.active === true;
}

export function endedRenewalCharge(status: string): boolean { return /expir|cancel|remov|devol|refund/i.test(status); }
