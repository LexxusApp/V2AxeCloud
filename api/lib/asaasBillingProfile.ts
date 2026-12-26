import type { SupabaseClient } from '@supabase/supabase-js';
import { asaasFindCustomerByEmail, type AsaasCustomerBilling } from './asaasClient.js';

const digits = (value: unknown) => String(value || '').replace(/\D/g, '');
export function registeredBillingValues(customer: AsaasCustomerBilling | null, metadata: Record<string, unknown> = {}) {
  const postalCode = digits(customer?.postalCode || metadata.cep);
  const rawPhone = digits(customer?.mobilePhone || customer?.phone || metadata.whatsapp);
  const phone = rawPhone.startsWith('55') && rawPhone.length > 11 ? rawPhone.slice(2) : rawPhone;
  // Registration stores the address as "street, number · district · city".
  // Only extract an explicitly recorded house number; never invent defaults.
  const recordedNumber = String(metadata.endereco || '').match(/^[^,]+,\s*(\d+[A-Za-z0-9/-]*|S\/?N)(?=\s*(?:[·,]|$))/i)?.[1];
  const addressNumber = String(customer?.addressNumber || metadata.numero || recordedNumber || '').trim();
  const cpf = digits(customer?.cpfCnpj);
  return { customerId: customer?.id || null, cpf: cpf.length === 11 ? cpf : '',
    postalCode: postalCode.length === 8 ? postalCode : '', addressNumber,
    phone: /^\d{10,11}$/.test(phone) ? phone : '' };
}

/** Resolve the house owner's billing data, never the delegated operator's email. */
export async function loadAsaasBillingProfile(sb: SupabaseClient, tenantId: string) {
  const { data, error } = await sb.auth.admin.getUserById(tenantId);
  if (error || !data?.user) throw new Error('Não foi possível consultar o cadastro do responsável.');
  const customer = await asaasFindCustomerByEmail(data.user.email || '');
  return registeredBillingValues(customer, data.user.user_metadata || {});
}
