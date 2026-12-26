import { standardMonthlyCents } from "../../lib/planPricing.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  formatAmountLabelFromCents,
  normalizeBillingCycle,
  resolvePremiumBillingAmountCents,
  type BillingCycle,
} from "./plansCatalog.js";

/** Contas de teste do Lucas — PIX mensal de R$ 6,00. Demais mensalidades seguem a data de cadastro. */
export const CHECKOUT_TEST_EMAILS = new Set([
  "testeanual@axecloud.com",
  "vendasmercadolivrev1@gmail.com",
]);
export const CHECKOUT_TEST_TENANT_IDS = new Set([
  "4b167a21-d208-4f36-8b97-692f9c8e44a3",
  "a9da71de-3b31-482f-ad60-e0154b17721d",
]);
export const CHECKOUT_TEST_MONTHLY_CENTS = 600; // R$ 6,00 exclusivo para teste do Lucas

export function checkoutTestOverrideCents(opts: {
  billingCycle: BillingCycle;
  email?: string | null;
  tenantId?: string | null;
}): number | null {
  if (normalizeBillingCycle(opts.billingCycle) !== "monthly") return null;
  const email = String(opts.email || "").trim().toLowerCase();
  const tid = String(opts.tenantId || "").trim();
  if (CHECKOUT_TEST_EMAILS.has(email) || CHECKOUT_TEST_TENANT_IDS.has(tid)) {
    return CHECKOUT_TEST_MONTHLY_CENTS;
  }
  return null;
}

/** Valor em centavos para cobrança EFI (plano Premium padrão). */
export async function resolveTenantPremiumAmountCents(
  supabaseAdmin: SupabaseClient,
  tenantId?: string | null,
  billingCycle: BillingCycle = "monthly"
): Promise<number> {
  const cycle = normalizeBillingCycle(billingCycle);
  const tid = String(tenantId || "").trim();
  if (tid && cycle === "monthly") {
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(tid);
    if (error || !data?.user?.created_at || data.user.id !== tid) {
      throw Object.assign(new Error("Não foi possível verificar o cadastro da casa."), { status: 503 });
    }
    const { email, created_at } = data.user;
    const override = checkoutTestOverrideCents({ billingCycle: cycle, email, tenantId: tid });
    return override ?? standardMonthlyCents(created_at);
  }

  return resolvePremiumBillingAmountCents(supabaseAdmin, cycle);
}

export async function resolveTenantPremiumAmountLabel(
  supabaseAdmin: SupabaseClient,
  tenantId?: string | null,
  billingCycle: BillingCycle = "monthly"
): Promise<string> {
  const cents = await resolveTenantPremiumAmountCents(
    supabaseAdmin,
    tenantId,
    billingCycle
  );
  return formatAmountLabelFromCents(cents);
}
