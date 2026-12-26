import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { isAsaasPaymentPaid, type AsaasPayment } from './asaasClient.js';
import { recordPaymentEvent, paymentEventKey } from './paymentEvents.js';

export function asaasCheckoutReference(tenantId: string, cycle: string, amountCents: number, requestId: string = randomUUID()): string {
  return `axecloud:${tenantId}:${cycle}:${amountCents}:${requestId}`;
}

export function parseAsaasCheckoutReference(value: unknown) {
  const match = /^axecloud:([a-f0-9-]{36}):(monthly|annual):([1-9]\d*):([a-f0-9-]{36})$/i.exec(String(value || ''));
  return match ? { tenantId: match[1], billingCycle: match[2] as 'monthly' | 'annual', amountCents: Number(match[3]) } : null;
}

/** Never trust the browser/webhook status: callers fetch this payment from Asaas. */
export async function confirmAsaasSubscriptionPayment(sb: SupabaseClient, payment: AsaasPayment, expectedTenantId?: string) {
  const reference = parseAsaasCheckoutReference(payment.externalReference);
  if (!reference || (expectedTenantId && reference.tenantId !== expectedTenantId) ||
      Math.round(Number(payment.value) * 100) !== reference.amountCents ||
      !['PIX', 'CREDIT_CARD'].includes(payment.billingType)) {
    throw new Error('Cobrança Asaas não corresponde a esta assinatura.');
  }
  const paid = !payment.deleted && isAsaasPaymentPaid(payment.status);
  if (!paid) return { paid: false, applied: false };
  const method = payment.billingType === 'PIX' ? 'pix' : 'card';
  const { data: applied, error } = await sb.rpc('apply_asaas_subscription_payment', {
    p_payment_id: payment.id, p_tenant_id: reference.tenantId,
    p_billing_cycle: reference.billingCycle, p_amount_cents: reference.amountCents, p_payment_method: method,
  });
  if (error) throw new Error('Pagamento confirmado no Asaas. A liberação será tentada novamente.');
  await recordPaymentEvent(sb, { provider: `asaas_${method}`, externalId: paymentEventKey([payment.id, 'paid']),
    tenantId: reference.tenantId, eventType: 'payment_confirmed', status: 'paid', paymentMethod: method,
    amountCents: reference.amountCents, billingCycle: reference.billingCycle, chargeId: payment.id,
    message: 'Pagamento confirmado pelo Asaas.', metadata: { providerStatus: payment.status } });
  return { paid: true, applied: applied === true };
}
